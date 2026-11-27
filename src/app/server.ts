import express from "express";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { closeBrowser } from "../browser.js";
import { createApi } from "./api.js";
import { readConfig } from "./config.js";

const config = readConfig();
const version = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version;
const { app } = createApi(config, undefined, version);
const server = createServer(app);

if (process.argv.includes("--dev")) {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    server: {
      middlewareMode: true,
      hmr: { server },
      fs: { allow: [resolve("frontend"), resolve("node_modules")] },
    },
  });
  app.use(vite.middlewares);
} else {
  const frontend = resolve("dist/frontend");
  app.use(express.static(frontend));
  app.get("/{*path}", (_req, res) => {
    res.sendFile(resolve(frontend, "index.html"));
  });
}
server.listen(config.PORT, config.HOST, () =>
  console.info(
    `CircuitAI is running at http://${config.HOST === "::1" ? "[::1]" : config.HOST}:${config.PORT}`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void closeBrowser().finally(() => process.exit(0));
  });
