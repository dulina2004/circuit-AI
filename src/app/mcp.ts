import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const address = new URL(process.env.CIRCUITAI_URL ?? "http://127.0.0.1:3000");
if (
  address.protocol !== "http:" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
  address.username ||
  address.password ||
  address.pathname !== "/" ||
  address.search ||
  address.hash
) {
  throw new Error(
    "CIRCUITAI_URL must be a local HTTP origin, such as http://127.0.0.1:3000.",
  );
}

const server = new McpServer({ name: "circuitai", version: "0.1.0" });
const jobId = z
  .string()
  .uuid()
  .describe("The job ID returned by circuitai_generate.");

async function api(path: string, body?: object) {
  const respond = (value: unknown, isError = false) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
    isError,
  });
  try {
    const response = await fetch(new URL("/api" + path, address), {
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
      return respond(
        { error: "The local address did not return a CircuitAI API response." },
        true,
      );
    return respond(await response.json(), !response.ok);
  } catch {
    return respond(
      {
        error: `Could not reach CircuitAI at ${address.origin}. Start the web app with npm start and check CIRCUITAI_URL.`,
      },
      true,
    );
  }
}

server.registerTool(
  "circuitai_status",
  {
    description:
      "Check the local CircuitAI application's configuration and Tinkercad session status.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => api("/status"),
);

server.registerTool(
  "circuitai_generate",
  {
    description:
      "Queue an Arduino circuit from a natural-language prompt. May create a new Tinkercad cloud design. Use circuitai_job with the returned job ID to get the result.",
    inputSchema: {
      prompt: z.string().trim().min(3).max(4000),
      simulate: z.boolean().optional(),
      autoRepair: z.boolean().optional(),
    },
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  ({ prompt, simulate, autoRepair }) =>
    api("/generate", { prompt, options: { simulate, autoRepair } }),
);

server.registerTool(
  "circuitai_job",
  {
    description:
      "Read a generation job's state, validation, simulation, and Tinkercad editor URL when available.",
    inputSchema: { jobId },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ({ jobId }) => api(`/jobs/${jobId}`),
);

server.registerTool(
  "circuitai_cancel",
  {
    description:
      "Cancel a queued or running generation. Any Tinkercad design already created remains in the account.",
    inputSchema: { jobId },
    annotations: { destructiveHint: true, openWorldHint: false },
  },
  ({ jobId }) => api(`/jobs/${jobId}/cancel`, {}),
);

await server.connect(new StdioServerTransport());
