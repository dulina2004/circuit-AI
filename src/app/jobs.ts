import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Config, Settings } from "./config.js";
import { createGemini, ResponseError } from "./gemini.js";
import { BuildDiagnostic, createTinkercad, projectId } from "./tinkercad.js";
import { validate, type Issue } from "./validate.js";
import type { CircuitSpec } from "../spec.js";

export interface Job {
  id: string;
  prompt: string;
  settings: Settings;
  status: string;
  createdAt: string;
  error?: string;
  attempt: number;
  provider?: string;
  model?: string;
  buildAttempt: number;
  specification?: CircuitSpec;
  explanation?: string;
  validation?: { errors: Issue[]; warnings: Issue[] };
  simulation?: { status: string; failures?: string[] };
  project?: {
    id: string;
    url: string;
    title: string;
    shareUrl: null;
    visibility: "unverified";
    createdAt: string;
    verifiedAt?: string;
    screenshot?: boolean;
  };
}
export const terminal = (state: string) =>
  ["completed", "failed", "cancelled"].includes(state);
const iso = () => new Date().toISOString();

export function createQueue(
  config: Config,
  gemini = createGemini(config),
  tinkercad = createTinkercad(),
) {
  mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(config.DATA_DIR, "circuitai.sqlite"));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_job ON events(job_id, seq);
    CREATE TABLE IF NOT EXISTS attempts (job_id TEXT NOT NULL REFERENCES jobs(id), seq INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(job_id, seq));
    CREATE TABLE IF NOT EXISTS projects (job_id TEXT PRIMARY KEY REFERENCES jobs(id), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id = 1), payload TEXT NOT NULL);
  `);
  const payload = <T>(row?: Record<string, unknown>) =>
    row ? (JSON.parse(String(row.payload)) as T) : undefined;
  const get = (id: string) =>
    payload<Job>(db.prepare("SELECT payload FROM jobs WHERE id = ?").get(id));
  const list = () =>
    db
      .prepare("SELECT payload FROM jobs ORDER BY rowid DESC")
      .all()
      .map((row) => payload<Job>(row)!);
  const events = (id: string, after = 0) =>
    db
      .prepare(
        "SELECT seq, payload FROM events WHERE job_id = ? AND seq > ? ORDER BY seq",
      )
      .all(id, after)
      .map((row) => ({
        seq: Number(row.seq),
        ...payload<{ status: string; message: string; at: string }>(row)!,
      }));
  const defaults: Settings = {
    model: config.GEMINI_MODEL,
    simulate: config.SIMULATION_ENABLED === "true",
    autoRepair: true,
    maxAttempts: config.MAX_GENERATION_ATTEMPTS,
  };
  const settings = () =>
    payload<Settings>(
      db.prepare("SELECT payload FROM settings WHERE id = 1").get(),
    ) ?? defaults;
  const saveSettings = (next: Settings) =>
    db
      .prepare(
        "INSERT INTO settings VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(JSON.stringify(next));
  const artifact = (id: string, kind: "specifications" | "screenshots") => {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid job identifier.");
    return join(
      config.GENERATED_DIR,
      kind,
      id + (kind === "specifications" ? ".json" : ".png"),
    );
  };

  function update(job: Job, status: string, message: string) {
    job.status = status;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        "INSERT INTO jobs VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, payload=excluded.payload",
      ).run(job.id, status, JSON.stringify(job));
      db.prepare("INSERT INTO events(job_id, payload) VALUES (?, ?)").run(
        job.id,
        JSON.stringify({ status, message, at: iso() }),
      );
      if (job.project)
        db.prepare(
          "INSERT INTO projects VALUES (?, ?) ON CONFLICT(job_id) DO UPDATE SET payload=excluded.payload",
        ).run(job.id, JSON.stringify(job.project));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (config.LOG_LEVEL === "info")
      console.info(JSON.stringify({ jobId: job.id, status }));
  }

  for (const job of list())
    if (!terminal(job.status) && job.status !== "queued") {
      job.error = "Generation was interrupted by an application restart.";
      update(job, "failed", job.error);
    }

  let active: { id: string; controller: AbortController } | undefined;
  let signingIn = false;
  let closed = false;
  let scheduled = false;
  const safeError = (error: unknown) => {
    const message =
      error instanceof Error ? error.message : "Generation failed.";
    return (
      config.GEMINI_API_KEY
        ? message.replaceAll(config.GEMINI_API_KEY, "[redacted]")
        : message
    ).slice(0, 2000);
  };

  async function run(job: Job, signal: AbortSignal) {
    const context: { previous?: unknown; feedback?: unknown } = {};
    const limit = job.settings.autoRepair ? job.settings.maxAttempts : 1;
    for (let attempt = 1; attempt <= limit; attempt++) {
      signal.throwIfAborted();
      job.attempt++;
      job.provider = "Gemini";
      job.model = job.settings.model;
      update(
        job,
        attempt === 1 ? "generating" : "repairing",
        attempt === 1
          ? `Gemini is designing the circuit and Arduino sketch.`
          : `Gemini is correcting issues from the previous attempt.`,
      );
      let response;
      try {
        const input = { prompt: job.prompt, ...context };
        response = await gemini(job.settings.model, input, signal, (model) =>
          update(
            job,
            job.status,
            job.settings.model
              ? `Gemini is switching to fallback model ${model}.`
              : `Trying Gemini model ${model} in automatic mode.`,
          ),
        );
      } catch (error) {
        signal.throwIfAborted();
        context.feedback = safeError(error);
        db.prepare("INSERT INTO attempts VALUES (?, ?, ?)").run(
          job.id,
          job.attempt,
          JSON.stringify({
            provider: "Gemini",
            model: job.model,
            feedback: context.feedback,
          }),
        );
        if (!(error instanceof ResponseError) || attempt === limit)
          throw new Error(safeError(error));
        continue;
      }
      job.model = response.model ?? job.model;
      if (response.status === "unsupported")
        throw new Error(safeError(new Error(response.explanation)));
      context.previous = response.specification;
      update(
        job,
        "validating",
        "Checking circuit schema, breadboard layout, electrical nets and sketch.",
      );
      const candidate = validate(context.previous, response.test);
      job.validation = {
        errors: candidate.errors,
        warnings: candidate.warnings,
      };
      db.prepare("INSERT INTO attempts VALUES (?, ?, ?)").run(
        job.id,
        job.attempt,
        JSON.stringify({
          validation: job.validation,
          usage: response.usage,
          provider: "Gemini",
          model: job.model,
        }),
      );
      if (
        !candidate.plan ||
        !candidate.spec ||
        !candidate.attached ||
        candidate.errors.length
      ) {
        context.feedback = candidate.errors;
        if (attempt === limit)
          throw new Error(
            safeError(
              new Error(
                `Gemini circuit validation failed after ${attempt} attempt(s). ${candidate.errors
                  .slice(0, 3)
                  .map((issue) => `${issue.stage}: ${issue.message}`)
                  .join(" ")}`,
              ),
            ),
          );
        continue;
      }
      job.specification = candidate.spec;
      job.explanation = response.explanation;
      job.simulation = undefined;
      const title = candidate.spec.title?.trim() || "CircuitAI circuit";
      if (!job.project) {
        update(job, "creating_project", "Creating a new Tinkercad design.");
        await tinkercad.create(
          title,
          (url) => {
            job.project = {
              id: projectId(url)!,
              url,
              title,
              shareUrl: null,
              visibility: "unverified",
              createdAt: iso(),
            };
            update(job, "creating_project", "Tinkercad issued a project URL.");
          },
          signal,
        );
      }
      const project = job.project;
      if (!project) throw new Error("Tinkercad did not return a project URL.");
      signal.throwIfAborted();
      project.verifiedAt = undefined;
      job.buildAttempt++;
      const checked = {
        ...candidate,
        spec: candidate.spec,
        plan: candidate.plan,
        attached: candidate.attached,
      };
      try {
        project.title = await tinkercad.build(project.url, checked, (stage) => {
          const messages = {
            placing_components:
              "Placing components and connecting wires in the editor.",
            uploading_code: "Uploading the Arduino sketch.",
            saving: "Waiting for Tinkercad to acknowledge edits.",
            verifying:
              "Comparing the reloaded design with the validated specification.",
            verifying_save_timeout:
              "Save acknowledgement timed out. Checking the saved design in a separate editor tab.",
          };
          update(job, stage, messages[stage]);
        });
      } catch (error) {
        signal.throwIfAborted();
        if (
          !(error instanceof BuildDiagnostic) ||
          attempt === limit ||
          job.buildAttempt >= config.MAX_BUILD_ATTEMPTS
        )
          throw error;
        context.feedback = { stage: "build", message: safeError(error) };
        update(
          job,
          "repairing",
          "The editor reported a build issue. Repair will use the same project.",
        );
        continue;
      }
      project.verifiedAt = iso();
      signal.throwIfAborted();
      if (job.settings.simulate && config.SIMULATION_ENABLED === "true") {
        update(job, "simulating", "Running the Tinkercad simulator.");
        try {
          job.simulation = await tinkercad.runSimulation(
            project.url,
            response.test,
            checked,
            signal,
          );
        } catch (error) {
          signal.throwIfAborted();
          job.simulation = { status: "failed", failures: [safeError(error)] };
        }
        if (job.simulation.status === "failed") {
          context.feedback = job.simulation.failures;
          if (attempt < limit && job.buildAttempt < config.MAX_BUILD_ATTEMPTS)
            continue;
        }
      } else
        job.simulation = {
          status: job.settings.simulate ? "unavailable" : "skipped",
        };
      signal.throwIfAborted();
      try {
        await mkdir(join(config.GENERATED_DIR, "screenshots"), {
          recursive: true,
          mode: 0o700,
        });
        await writeFile(
          artifact(job.id, "screenshots"),
          await tinkercad.screenshot(project.url),
          { mode: 0o600 },
        );
        project.screenshot = true;
      } catch {
        update(
          job,
          "verifying",
          "Saved circuit verified. Screenshot capture was unavailable.",
        );
      }
      signal.throwIfAborted();
      if (job.simulation.status === "failed")
        throw new Error(
          "The circuit was saved, but simulation failed. See simulation diagnostics.",
        );
      return;
    }
  }

  async function pump() {
    if (closed || active || signingIn) return;
    const job = payload<Job>(
      db
        .prepare(
          "SELECT payload FROM jobs WHERE state='queued' ORDER BY rowid LIMIT 1",
        )
        .get(),
    );
    if (!job) return;
    const controller = new AbortController();
    active = { id: job.id, controller };
    let status = "completed",
      message = "Circuit saved and verified in Tinkercad.";
    try {
      await run(job, controller.signal);
      controller.signal.throwIfAborted();
    } catch (error) {
      status = controller.signal.aborted ? "cancelled" : "failed";
      message =
        status === "cancelled"
          ? "Generation cancelled. Any created design remains in Tinkercad."
          : safeError(error);
      job.error = message;
    } finally {
      update(job, status, message);
      if (job.specification) {
        try {
          await mkdir(join(config.GENERATED_DIR, "specifications"), {
            recursive: true,
            mode: 0o700,
          });
          await writeFile(
            artifact(job.id, "specifications"),
            JSON.stringify(job, null, 2),
            { mode: 0o600 },
          );
        } catch {
          update(
            job,
            status,
            "Artifact export failed. The validated specification remains available in the database.",
          );
        }
      }
      active = undefined;
      wake();
    }
  }

  function wake() {
    if (closed || scheduled) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      void pump().catch(() =>
        console.error(
          JSON.stringify({ error: "Job worker persistence failed." }),
        ),
      );
    });
  }

  function enqueue(prompt: string, preferences: Settings) {
    if (
      Number(
        db
          .prepare("SELECT COUNT(*) AS total FROM jobs WHERE state='queued'")
          .get()?.total,
      ) >= 20
    )
      return undefined;
    const job: Job = {
      id: randomUUID(),
      prompt,
      settings: preferences,
      status: "queued",
      createdAt: iso(),
      attempt: 0,
      buildAttempt: 0,
    };
    update(job, "queued", "Waiting for the generation worker.");
    wake();
    return job;
  }

  function cancel(id: string) {
    const job = get(id);
    if (!job || terminal(job.status)) return false;
    if (active?.id === id) active.controller.abort();
    else update(job, "cancelled", "Queued generation cancelled.");
    return true;
  }

  function login() {
    if (active || signingIn || closed) return false;
    signingIn = true;
    void tinkercad.login().finally(() => {
      signingIn = false;
      wake();
    });
    return true;
  }

  wake();
  return {
    enqueue,
    cancel,
    get,
    list,
    events,
    settings,
    saveSettings,
    artifact,
    login,
    status: tinkercad.status,
    close: () => {
      if (active || signingIn) return false;
      if (!closed) {
        closed = true;
        db.close();
      }
      return true;
    },
  };
}
