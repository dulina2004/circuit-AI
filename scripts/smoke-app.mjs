// Live, opt-in: start CircuitAI first. This creates a new design in the signed-in account.
import { setTimeout as sleep } from "node:timers/promises";

if (!process.argv.includes("--live")) {
  console.error(
    "This creates a new Tinkercad project. Run npm run smoke:app -- --live when signed in.",
  );
  process.exit(2);
}
const root = new URL(process.env.CIRCUITAI_URL ?? "http://127.0.0.1:3000");
if (!["localhost", "127.0.0.1", "[::1]"].includes(root.hostname))
  throw new Error("Use a local CircuitAI URL.");
const send = async (url, options) => {
  const response = await fetch(new URL("/api" + url, root), {
    ...options,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
};
const created = await send("/generate", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    prompt:
      process.argv.slice(process.argv.indexOf("--live") + 1).join(" ") ||
      "Blink a single external green LED on Arduino D13 at one second intervals with a 220 ohm resistor.",
    options: { simulate: true, autoRepair: true },
  }),
});
console.log("Job", created.jobId);
let last;
for (let attempt = 0; attempt < 300; attempt++) {
  const job = await send("/jobs/" + created.jobId);
  if (last !== job.status) {
    console.log(job.status);
    last = job.status;
  }
  if (["failed", "cancelled", "completed"].includes(job.status)) {
    if (job.project) console.log("Editor URL", job.project.url);
    if (job.simulation) console.log("Simulation", job.simulation.status);
    if (job.status !== "completed" || !job.project?.verifiedAt)
      throw new Error(job.error || "Saved project verification failed.");
    process.exit(0);
  }
  await sleep(3000);
}
throw new Error(
  "Stopped waiting after 15 minutes. Check the job in CircuitAI.",
);
