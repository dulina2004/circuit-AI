import express, { type ErrorRequestHandler } from "express";
import { resolve } from "node:path";
import { z, ZodError } from "zod";
import { PARTS } from "../catalog.js";
import { settingsSchema, type Config } from "./config.js";
import { examples } from "./gemini.js";
import { createQueue, terminal } from "./jobs.js";

const requestSchema = z
  .object({
    prompt: z.string().trim().min(3).max(4000),
    options: z
      .object({
        simulate: z.boolean().optional(),
        autoRepair: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

export function createApi(
  config: Config,
  queue = createQueue(config),
  version = "0.1.0",
) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const host = req.get("host") ?? "";
    const origin = req.get("origin");
    if (
      !loopback.test(host) ||
      (origin && origin !== "http://" + host) ||
      req.get("sec-fetch-site") === "cross-site"
    ) {
      res.status(403).json({
        error: "CircuitAI accepts same-origin loopback requests only.",
      });
      return;
    }
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  app.use(
    "/api",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      if (
        ["POST", "PATCH"].includes(req.method) &&
        !req.is("application/json")
      ) {
        res
          .status(415)
          .json({ error: "An application/json request is required." });
        return;
      }
      next();
    },
    express.json({ limit: "16kb" }),
  );
  const api = express.Router();
  app.use("/api", api);
  const status = () => ({
    tinkercad: queue.status(),
    geminiConfigured: Boolean(config.GEMINI_API_KEY),
    hasGeminiKey: Boolean(config.GEMINI_API_KEY),
    model: queue.settings().model,
    simulationEnabled: config.SIMULATION_ENABLED === "true",
    version,
  });
  api.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  api.get("/status", (_req, res) => {
    res.json(status());
  });
  api.get("/tinkercad/status", (_req, res) => {
    res.json(queue.status());
  });
  api.get("/components", (_req, res) => {
    res.json(PARTS);
  });
  api.get("/examples", (_req, res) => {
    res.json(examples);
  });
  api.get("/settings", (_req, res) => {
    res.json(queue.settings());
  });
  api.patch("/settings", (req, res) => {
    const values = settingsSchema.partial().parse(req.body);
    const next = { ...queue.settings(), ...values };
    queue.saveSettings(next);
    res.json(next);
  });
  api.post("/tinkercad/login", (_req, res) => {
    if (!queue.login()) {
      res.status(409).json({
        error: "Wait for the active generation or sign-in to finish.",
      });
      return;
    }
    res.status(202).json({ success: true });
  });

  const routerForRecords = express.Router();
  api.use("/jobs", routerForRecords);
  const projects = express.Router();
  api.use("/projects", projects);
  api.get("/jobs", (_req, res) => {
    res.json(queue.list().map(({ specification: _spec, ...job }) => job));
  });
  api.get("/projects", (_req, res) => {
    res.json(
      queue
        .list()
        .filter((job) => job.project)
        .map(({ specification: _spec, ...job }) => job),
    );
  });
  for (const router of [routerForRecords, projects])
    router.get("/:id", (req, res) => {
      const job = queue.get(req.params.id);
      if (!job || (router === projects && !job.project)) {
        res.status(404).json({ error: "Record not found." });
        return;
      }
      res.json(job);
    });
  let rateWindow = Date.now();
  let submissions = 0;
  function rateAllowed() {
    if (Date.now() - rateWindow >= 60_000) {
      submissions = 0;
      rateWindow = Date.now();
    }
    return ++submissions <= 12;
  }
  function enqueue(
    res: express.Response,
    prompt: string,
    preferences = queue.settings(),
  ) {
    if (!rateAllowed()) {
      res.status(429).json({
        error: "Too many generation requests. Try again in a minute.",
      });
      return;
    }
    if (!config.GEMINI_API_KEY) {
      res.status(503).json({
        error: "Configure a Gemini API key first.",
      });
      return;
    }
    const job = queue.enqueue(prompt, preferences);
    if (!job) {
      res.status(429).json({ error: "The generation queue is full." });
      return;
    }
    res.status(202).json({ success: true, jobId: job.id, status: job.status });
  }
  api.post("/generate", (req, res) => {
    const request = requestSchema.parse(req.body);
    enqueue(res, request.prompt, { ...queue.settings(), ...request.options });
  });
  routerForRecords.post("/:id/cancel", (req, res) => {
    if (!queue.cancel(req.params.id)) {
      res.status(409).json({ error: "This job is no longer cancellable." });
      return;
    }
    res.status(202).json({ success: true });
  });
  routerForRecords.post("/:id/retry", (req, res) => {
    const job = queue.get(req.params.id);
    if (!job || !["failed", "cancelled"].includes(job.status)) {
      res.status(409).json({
        error: "Only failed or cancelled jobs can be retried as new jobs.",
      });
      return;
    }
    enqueue(res, job.prompt, {
      ...queue.settings(),
      simulate: job.settings.simulate,
      autoRepair: job.settings.autoRepair,
    });
  });
  let streams = 0;
  routerForRecords.get("/:id/events", (req, res) => {
    const id = req.params.id;
    if (!queue.get(id)) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    if (streams >= 24) {
      res.status(429).json({ error: "Too many progress connections." });
      return;
    }
    let seq = Number(req.get("last-event-id") ?? 0);
    if (!Number.isSafeInteger(seq) || seq < 0) seq = 0;
    res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    streams++;
    const send = () => {
      const events = queue.events(id, seq);
      for (const event of events) {
        res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
        seq = event.seq;
      }
      if (terminal(queue.get(id)!.status)) {
        res.write("event: finished\ndata: {}\n\n");
        res.end();
      } else if (!events.length) res.write(": heartbeat\n\n");
    };
    const timer = setInterval(send, 750);
    res.on("close", () => {
      streams--;
      clearInterval(timer);
    });
    send();
  });

  for (const router of [routerForRecords, projects]) {
    router.get("/:id/specification", (req, res) => {
      const spec = queue.get(req.params.id)?.specification;
      if (!spec) {
        res.status(404).json({ error: "Validated specification unavailable." });
        return;
      }
      res.attachment("circuit.json").json(spec);
    });
    router.get("/:id/code", (req, res) => {
      const code = queue.get(req.params.id)?.specification?.code;
      if (!code) {
        res.status(404).json({ error: "Arduino sketch unavailable." });
        return;
      }
      res.attachment("circuit.ino").type("text/plain").send(code);
    });
    router.get("/:id/screenshot", (req, res, next) => {
      if (!queue.get(req.params.id)?.project?.screenshot) {
        res.status(404).json({ error: "Screenshot unavailable." });
        return;
      }
      res.sendFile(
        resolve(queue.artifact(req.params.id, "screenshots")),
        (error) => {
          if (error) next(error);
        },
      );
    });
  }
  api.use((_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({
        error: error.issues
          .map((issue) => issue.path.join(".") + " " + issue.message)
          .join(", "),
      });
      return;
    }
    const code = Number(error.status);
    if ([400, 404, 413].includes(code)) {
      res.status(code).json({
        error: {
          400: "Invalid JSON body.",
          404: "File not found.",
          413: "Request body is too large.",
        }[code],
      });
      return;
    }
    console.error(
      JSON.stringify({ error: "Local API request failed", type: error.name }),
    );
    res
      .status(500)
      .json({ error: "The local API could not complete this request." });
  };
  app.use(errors);
  return { app, queue };
}
