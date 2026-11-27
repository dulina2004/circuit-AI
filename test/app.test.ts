import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import type { GoogleGenAI } from "@google/genai";
import { planCircuit } from "../src/spec.js";
import { createApi } from "../src/app/api.js";
import { readConfig } from "../src/app/config.js";
import { createGemini, examples, parseResponse } from "../src/app/gemini.js";
import { createQueue, terminal } from "../src/app/jobs.js";
import { createTinkercad, projectId } from "../src/app/tinkercad.js";
import { validate } from "../src/app/validate.js";
import { observationSchedule, observe } from "../src/app/observations.js";

const blink = examples.find((e) => e.id === "blink")!.specification;

test("save timeout verifies a separate editor and only reloads the working tab on a match", async () => {
  const candidate = validate(blink);
  assert.ok(candidate.plan && candidate.spec && candidate.attached);
  const { plan, spec, attached } = candidate;
  const checked = { ...candidate, plan, spec, attached };
  const url = "https://www.tinkercad.com/things/MockSave/editel";
  const saved = {
    url,
    title: "Blink",
    arduino: true,
    code: spec.code ?? null,
    wires: plan.wires.map((wire) => ({ ...wire, color: "blue" })),
    parts: plan.parts.map((part) => ({
      ref: part.ref,
      did: part.did,
      type: spec.parts.find((p) => p.ref === part.ref)!.type,
      props: {},
      holes: Object.fromEntries(
        [...attached]
          .filter(([pin]) => pin.startsWith(part.ref + "."))
          .map(([pin, hole]) => [pin.slice(part.ref.length + 1), hole]),
      ),
    })),
  };
  for (const mode of [
    "acknowledged",
    "late match",
    "mismatch",
    "unavailable",
  ] as const) {
    const operations: string[] = [];
    const service = createTinkercad({
      buildCircuit: async () => ({
        placed: {},
        errors: [],
        codeSaved: true,
        saveAcknowledged: mode === "acknowledged",
      }),
      readCircuit: async () => {
        operations.push("working");
        return saved;
      },
      readSavedCircuit: async (target) => {
        assert.equal(target, url);
        operations.push("separate");
        if (mode === "unavailable") throw new Error("page closed");
        return mode === "mismatch" ? { ...saved, code: "" } : saved;
      },
      reloadVerifiedCircuit: async (target) => {
        assert.equal(target, url);
        operations.push("reload");
      },
    });
    const pending = service.build(url, checked, (stage) =>
      operations.push(stage),
    );
    if (mode === "mismatch" || mode === "unavailable") {
      await assert.rejects(pending, /working tab was left intact/);
      assert.deepEqual(operations, ["verifying_save_timeout", "separate"]);
    } else {
      assert.equal(await pending, "Blink");
      assert.deepEqual(
        operations,
        mode === "acknowledged"
          ? ["verifying", "working"]
          : ["verifying_save_timeout", "separate", "reload"],
      );
    }
  }
});

test("blink checks accept observed transitions despite wall-clock drift", () => {
  const schedule = observationSchedule({
    assertions: [
      { ref: "led1", at_ms: 500, ledOn: true },
      { ref: "led1", at_ms: 1500, ledOn: false },
    ],
    presses: [],
  });
  assert.ok(schedule.samples.length >= 20);
  const observations = [
    {
      at_ms: 500,
      sim_time: "00:00:01",
      leds: { led1: { on: true, level: 0.37 } },
      servos: {},
    },
    {
      at_ms: 850,
      sim_time: "00:00:01",
      leds: { led1: { on: false, level: 0 } },
      servos: {},
    },
    {
      at_ms: 1500,
      sim_time: "00:00:02",
      leds: { led1: { on: true, level: 1 } },
      servos: {},
    },
  ];
  assert.deepEqual(observe(schedule, observations).unverified, []);
  assert.match(observe(schedule, observations).notes[0], /state changes/);
  assert.equal(
    observe(schedule, observations.slice(0, 2)).unverified.length,
    1,
  );
  assert.equal(
    observe(
      schedule,
      observations.map((sample) => ({ ...sample, sim_time: null })),
    ).unverified.length,
    1,
  );
});
const valid = () => structuredClone(blink);
const testConfig = readConfig({
  GEMINI_API_KEY: "private-example",
  GEMINI_MODEL: "example",
  LOG_LEVEL: "error",
});
const envelope = {
  status: "circuit" as const,
  explanation: "An LED blinks.",
  specification: blink,
};
const raw = JSON.stringify(envelope);
type Request = GoogleGenAI["models"]["generateContent"];
const fake = (result: unknown) => result as Awaited<ReturnType<Request>>;

test("original MCP stdio server lists its tools and catalog", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../src/index.js", import.meta.url))],
    stderr: "pipe",
  });
  const client = new Client({ name: "circuitai-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "tinkercad_build_circuit"));
    const response = await client.callTool({
      name: "tinkercad_list_parts",
      arguments: { query: "led" },
    });
    assert.notEqual(response.isError, true);
    assert.match(JSON.stringify(response), /cathode/);
  } finally {
    await client.close();
  }
});

test("Gemini discovers models with only a key and reuses a model that accepts generation", async () => {
  const config = readConfig({ GEMINI_API_KEY: "test" });
  let listings = 0;
  const calls: string[] = [];
  const sdk: Request = async ({ model }) => {
    calls.push(model);
    if (model === "gemini-3.5-flash-lite")
      throw Object.assign(new Error("quota"), { status: 429 });
    return fake({ text: raw });
  };
  const discover = async () => {
    listings++;
    return [
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite-image",
    ].map((id) => ({
      name: "models/" + id,
      supportedActions: ["generateContent"],
    }));
  };
  const generate = createGemini(config, sdk, 100, 1, discover);
  const signal = new AbortController().signal;
  assert.equal((await generate("", {}, signal)).model, "gemini-4-hydrogen");
  assert.equal((await generate("", {}, signal)).model, "gemini-4-hydrogen");
  assert.deepEqual(calls, [
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
    "gemini-4-hydrogen",
  ]);
  assert.equal(listings, 1);
});

test("Gemini structured response validation and unsupported requests", async () => {
  assert.deepEqual(parseResponse(raw).specification, blink);
  assert.throws(() => parseResponse(undefined), /empty/);
  assert.throws(() => parseResponse("plaintext"), /invalid JSON/);
  assert.throws(() => parseResponse('{"status":"other"}'), /schema mismatch/);
  assert.equal(
    parseResponse(
      '{"status":"unsupported","explanation":"Unsupported hardware"}',
    ).status,
    "unsupported",
  );
  const sdk: Request = async (request) => {
    assert.equal(request.config?.responseMimeType, "application/json");
    assert.ok(request.config?.responseJsonSchema);
    assert.equal(request.model, "example");
    return fake({ text: raw, usageMetadata: { totalTokenCount: 200 } });
  };
  const response = await createGemini(testConfig, sdk)(
    "example",
    { prompt: "Blink an LED" },
    new AbortController().signal,
  );
  assert.equal(response.usage?.totalTokenCount, 200);
});

test("Gemini tries the configured fallback after persistent 503s and stops on invalid credentials", async () => {
  const config = readConfig({
    GEMINI_API_KEY: "test",
    GEMINI_MODEL: "primary",
    GEMINI_FALLBACK_MODELS: "primary, fallback, fallback",
  });
  const calls: string[] = [];
  const switches: string[] = [];
  const sdk: Request = async ({ model }) => {
    calls.push(model);
    if (model === "primary")
      throw Object.assign(new Error("overloaded"), { status: 503 });
    return fake({ text: raw });
  };
  const signal = new AbortController().signal;
  const result = await createGemini(config, sdk, 100, 1)(
    "primary",
    {},
    signal,
    (model) => switches.push(model),
  );
  assert.equal(result.model, "fallback");
  assert.deepEqual(calls, ["primary", "primary", "primary", "fallback"]);
  assert.deepEqual(switches, ["fallback"]);
  const rejected: Request = async () => {
    throw Object.assign(new Error("permission denied"), { status: 403 });
  };
  await assert.rejects(
    createGemini(config, rejected)("primary", {}, signal, () =>
      assert.fail("unexpected fallback"),
    ),
    /permissions/,
  );
});

test("Gemini uses a smaller provider schema and retries HTTP 400 without legacy temperature", async () => {
  const config = readConfig({
    GEMINI_API_KEY: "mock",
    GEMINI_TEMPERATURE: "0.2",
  });
  const temperatures: unknown[] = [];
  const sdk: Request = async ({ config: request }) => {
    temperatures.push(request?.temperature);
    assert.ok(request?.responseJsonSchema);
    assert.doesNotMatch(
      JSON.stringify(request.responseJsonSchema),
      /"maxItems"/,
    );
    if (request.temperature !== undefined)
      throw Object.assign(new Error("Unsupported field temperature"), {
        status: 400,
      });
    return fake({ text: raw });
  };
  const signal = new AbortController().signal;
  await createGemini(config, sdk)("primary", {}, signal);
  assert.deepEqual(temperatures, [0.2, undefined]);
  assert.ok(
    readConfig({ GEMINI_TEMPERATURE: "" }).GEMINI_TEMPERATURE === undefined,
  );
  assert.ok(
    validate({ ...blink, wires: Array(151).fill(blink.wires[0]) }).errors
      .length,
  );
});

test("Gemini retries rate limits, maps timeouts, and respects cancellation", async () => {
  let calls = 0;
  const rateLimited: Request = async () => {
    if (++calls < 3) throw Object.assign(new Error("quota"), { status: 429 });
    return fake({ text: raw });
  };
  await createGemini(
    testConfig,
    rateLimited,
    100,
    1,
  )("example", {}, new AbortController().signal);
  assert.equal(calls, 3);
  const slow: Request = async (request) => {
    await sleep(2000, undefined, { signal: request.config?.abortSignal });
    return fake({});
  };
  await assert.rejects(
    createGemini(
      testConfig,
      slow,
      10,
      1,
    )("example", {}, new AbortController().signal),
    /timed out/i,
  );
  const controller = new AbortController();
  const pending = createGemini(testConfig, slow)(
    "example",
    {},
    controller.signal,
  );
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

for (const example of examples)
  test("repository circuit validates: " + example.id, () => {
    assert.deepEqual(validate(example.specification).errors, []);
  });

test("circuits reject invalid parts, pins, layout, shorts, and unprotected LEDs", () => {
  const mutations: [RegExp, (spec: typeof blink) => void][] = [
    [/duplicate ref/i, (spec) => spec.parts.push(spec.parts[0])],
    [
      /unknown part/i,
      (spec) => {
        spec.parts[0].type = "imaginary";
      },
    ],
    [/no pin/i, (spec) => spec.wires.push(["uno.D99", "2a"])],
    [
      /not a breadboard hole/i,
      (spec) => {
        spec.parts[0].at = "31f";
      },
    ],
    [
      /series resistor/i,
      (spec) => {
        spec.parts[0].props = { ohms: 10 };
      },
    ],
    [/direct short/i, (spec) => spec.wires.push(["uno.GND1", "uno.5V"])],
    [/conflicting uno/i, (spec) => spec.wires.push(["uno.D6", "uno.D7"])],
    [/has no pin/i, (spec) => spec.wires.push(["led1.constructor", "2a"])],
  ];
  for (const [expected, mutate] of mutations) {
    const spec = valid();
    mutate(spec);
    assert.match(
      validate(spec)
        .errors.map((e) => e.message)
        .join("\n"),
      expected,
    );
  }
});

for (const [name, part, connections, code] of [
  [
    "street light",
    { ref: "sensor", type: "photoresistor", at: "16i", angle: 0 },
    [
      ["uno.5V", "16j"],
      ["17j", "uno.A0"],
      ["21j", "T-"],
    ],
    "analogRead(A0) < 400",
  ],
  [
    "potentiometer brightness",
    { ref: "sensor", type: "potentiometer", at: "16i", angle: 0 },
    [
      ["uno.5V", "16j"],
      ["17j", "uno.A0"],
      ["18j", "T-"],
    ],
    "analogRead(A0) < 400",
  ],
  [
    "temperature sensor",
    { ref: "sensor", type: "tmp36", at: "16i", angle: 0 },
    [
      ["uno.5V", "16j"],
      ["17j", "uno.A0"],
      ["18j", "T-"],
    ],
    "analogRead(A0) > 150",
  ],
  [
    "PIR alarm",
    { ref: "sensor", type: "pir", at: "16i", angle: 0 },
    [
      ["uno.D2", "16j"],
      ["17j", "uno.5V"],
      ["18j", "T-"],
    ],
    "digitalRead(2)",
  ],
] as const)
  test("validates representative " + name, () => {
    const spec = valid();
    spec.parts.push({ ...part });
    spec.wires.push(...connections.map(([a, b]): [string, string] => [a, b]));
    if (name === "street light")
      spec.parts.push({
        ref: "divider",
        type: "resistor",
        at: "17g",
        angle: 90,
        props: { ohms: 10000 },
      });
    if (name === "PIR alarm")
      spec.parts.push({ ref: "alarm", type: "piezo", at: "22i", angle: 0 });
    if (name === "PIR alarm") spec.wires.push(["uno.D8", "22j"], ["27j", "T-"]);
    spec.code = name.includes("brightness")
      ? "void setup() { pinMode(9, OUTPUT); } void loop() { analogWrite(9, analogRead(A0) / 4); }"
      : `void setup() { pinMode(13, OUTPUT); } void loop() { digitalWrite(13, ${code}); }`;
    if (name.includes("brightness"))
      spec.wires = spec.wires.map((w) =>
        Array.isArray(w) && w[0] === "uno.D13" ? ["uno.D9", w[1]] : w,
      );
    assert.deepEqual(validate(spec).errors, []);
  });

test("validates an ultrasonic parking sensor with a piezo output", () => {
  const spec = structuredClone(
    examples.find((example) => example.id === "ultrasonic-distance")!
      .specification,
  );
  spec.parts.push({ ref: "alarm", type: "piezo", at: "22d", angle: 0 });
  spec.wires.push(["uno.D8", "22a"], ["27a", "T-"]);
  spec.code = spec.code!.replace(
    "digitalWrite(LED, cm >= 0 && cm <= 100 ? HIGH : LOW);",
    "if (cm >= 0 && cm <= 100) tone(8, 1000, 120);",
  );
  assert.deepEqual(validate(spec).errors, []);
});

test("legacy raw part settings keep their optional prefix", () => {
  const spec = valid();
  spec.parts[0].raw = { resistance: [330] };
  // CircuitAI excludes raw settings, but the original MCP circuit schema accepts them.
  assert.deepEqual(planCircuit(spec).parts[0].props.at(-1), [
    "resistance",
    330,
    undefined,
  ]);
});

test("configuration rejects public bind, invalid attempts and invalid temperature", () => {
  assert.throws(() => readConfig({ HOST: "0.0.0.0" }), /HOST/);
  assert.throws(
    () => readConfig({ MAX_GENERATION_ATTEMPTS: "0", GEMINI_TEMPERATURE: "3" }),
    /GEMINI_TEMPERATURE.*MAX_GENERATION_ATTEMPTS/,
  );
  assert.equal(
    projectId("https://www.tinkercad.com/things/ABC123-mock/editel"),
    "ABC123",
  );
  assert.equal(
    projectId("https://elsewhere.example/things/ABC123/editel"),
    undefined,
  );
});

test("REST and MCP share the job lifecycle, repair, queue, SSE, downloads and persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "circuitai-test-"));
  const config = { ...testConfig, DATA_DIR: dir, GENERATED_DIR: dir };
  let running = 0;
  let repairs = 0;
  let builds = 0;
  let creations = 0;
  let simulations = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gemini: ReturnType<typeof createGemini> = async (
    _model,
    input,
    signal,
  ) => {
    assert.equal(++running, 1);
    try {
      const request = input as { prompt: string; feedback?: unknown };
      if (request.prompt === "First project") await gate;
      signal.throwIfAborted();
      if (!request.feedback)
        return {
          ...envelope,
          specification: { ...blink, parts: blink.parts.slice(1) },
          usage: undefined,
        };
      repairs++;
      return { ...envelope, usage: undefined };
    } finally {
      running--;
    }
  };
  const mock: ReturnType<typeof createTinkercad> = {
    login: async () => {},
    status: () => ({
      session: "unknown",
      browser: false,
      loginError: undefined,
    }),
    create: async (_title, record) => {
      const url = `https://www.tinkercad.com/things/Mock${++creations}/editel`;
      record(url);
      return url;
    },
    build: async (_url, _candidate, progress) => {
      builds++;
      progress("verifying");
      return "Saved circuit";
    },
    screenshot: async () => Buffer.from("mock screenshot"),
    runSimulation: async () => ({
      status: ++simulations === 1 ? "failed" : "executed",
      failures: simulations === 1 ? ["LED assertion failed"] : [],
      serial: null,
      warnings: [],
      samples: [],
    }),
  };
  const queue = createQueue(config, gemini, mock);
  const server = createApi(config, queue).app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const root = `http://127.0.0.1:${address.port}/api`;
  const bridge = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../src/app/mcp.js", import.meta.url))],
    env: { CIRCUITAI_URL: root.slice(0, -4) },
    stderr: "pipe",
  });
  const client = new Client({
    name: "circuitai-bridge-test",
    version: "1.0.0",
  });
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, false, JSON.stringify(result));
    assert.ok(Array.isArray(result.content));
    assert.equal(result.content[0]?.type, "text");
    return JSON.parse(result.content[0].text);
  }
  const post = (
    url: string,
    body = {},
    method = "POST",
    extra: Record<string, string> = {},
  ) =>
    fetch(root + url, {
      method,
      headers: { "Content-Type": "application/json", ...extra },
      body: JSON.stringify(body),
    });
  try {
    await client.connect(bridge);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "circuitai_cancel",
      "circuitai_generate",
      "circuitai_job",
      "circuitai_status",
    ]);
    const status = await call("circuitai_status");
    assert.equal(status.geminiConfigured, true);
    assert.equal(JSON.stringify(status).includes(config.GEMINI_API_KEY), false);
    assert.equal(
      (
        await post("/generate", { prompt: "valid prompt" }, "POST", {
          Origin: "https://invalid.example",
        })
      ).status,
      403,
    );
    assert.equal((await post("/generate", { prompt: " " })).status, 400);
    assert.equal(
      (await post("/settings", { maxAttempts: 4 }, "PATCH")).status,
      200,
    );
    assert.equal(
      (await (await fetch(root + "/settings")).json()).maxAttempts,
      4,
    );
    const first = await call("circuitai_generate", { prompt: "First project" });
    assert.match(first.jobId, /^[a-f0-9-]+$/);
    const second = await (
      await post("/generate", { prompt: "Second project" })
    ).json();
    assert.equal(
      (await (await fetch(root + "/jobs/" + second.jobId)).json()).status,
      "queued",
    );
    assert.equal(
      (await call("circuitai_cancel", { jobId: second.jobId })).success,
      true,
    );
    release();
    const events = await (
      await fetch(root + "/jobs/" + first.jobId + "/events")
    ).text();
    assert.match(events, /"status":"repairing"/);
    assert.match(events, /"status":"completed"/);
    assert.equal(repairs, 2);
    assert.equal(builds, 2);
    assert.equal(creations, 1);
    const code = await fetch(root + "/jobs/" + first.jobId + "/code");
    assert.match(code.headers.get("content-disposition")!, /circuit.ino/);
    assert.equal(await code.text(), blink.code);
    assert.deepEqual(
      await (
        await fetch(root + "/projects/" + first.jobId + "/specification")
      ).json(),
      blink,
    );
    assert.equal(queue.get(first.jobId)?.simulation?.status, "executed");
    const completed = await call("circuitai_job", { jobId: first.jobId });
    assert.equal(completed.status, "completed");
    assert.equal(completed.project.url, queue.get(first.jobId)?.project?.url);
    for (let i = 0; i < 30 && !queue.close(); i++) await sleep(10);
    const reopened = createQueue(config, gemini, mock);
    assert.equal(reopened.get(first.jobId)?.project?.title, "Saved circuit");
    assert.equal(reopened.get(second.jobId)?.status, "cancelled");
    assert.equal(reopened.settings().maxAttempts, 4);
    assert.ok(terminal(reopened.get(first.jobId)!.status));
    assert.ok(reopened.close());
  } finally {
    release();
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (let i = 0; i < 30; i++) {
      try {
        if (queue.close()) break;
      } catch {
        break;
      }
      await sleep(10);
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
