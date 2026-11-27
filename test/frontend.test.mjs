import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import express from "express";
import { chromium } from "playwright-core";
import { createApi } from "../dist/app/api.js";
import { readConfig } from "../dist/app/config.js";
import { examples } from "../dist/app/gemini.js";
import { createQueue } from "../dist/app/jobs.js";

test("built frontend submits a prompt, streams progress, exposes results and downloads, and edits settings", async () => {
  const dir = await mkdtemp(join(tmpdir(), "circuitai-ui-"));
  const config = readConfig({
    GEMINI_API_KEY: "mock",
    GEMINI_MODEL: "mock",
    DATA_DIR: dir,
    GENERATED_DIR: dir,
    LOG_LEVEL: "error",
  });
  const specification = examples.find(
    (example) => example.id === "blink",
  ).specification;
  const gemini = async (_model, input) =>
    input.prompt.includes("unsupported")
      ? { status: "unsupported", explanation: "This fixture is unsupported." }
      : {
          status: "circuit",
          explanation: "The external LED blinks once per second.",
          specification,
        };
  const tinkercad = {
    status: () => ({ session: "signed_in", browser: false }),
    login: async () => {},
    create: async (_title, store) => {
      const url = "https://www.tinkercad.com/things/MockFixture/editel";
      store(url);
      return url;
    },
    build: async (_url, _candidate, progress) => {
      progress("saving");
      progress("verifying");
      return "Test Blink";
    },
    screenshot: async () => {
      throw new Error("Screenshot unavailable in mock");
    },
    runSimulation: async () => ({ status: "executed", samples: [] }),
  };
  const queue = createQueue(config, gemini, tinkercad);
  const { app } = createApi(config, queue);
  app.use(express.static(resolve("dist/frontend")));
  app.get("/{*path}", (_request, response) =>
    response.sendFile(resolve("dist/frontend/index.html")),
  );

  const server = app.listen(0, "127.0.0.1");
  let browser;
  try {
    await once(server, "listening");
    browser = await chromium.launch({
      channel: process.env.TINKERCAD_BROWSER_CHANNEL ?? "chrome",
      headless: true,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const exceptions = [];
    page.on("pageerror", (error) => exceptions.push(error.message));
    const home = `http://127.0.0.1:${server.address().port}`;
    await page.goto(home);
    await page
      .getByRole("heading", { name: "Turn your ideas into real circuits." })
      .waitFor();
    await page
      .getByRole("button", { name: "Blink a single LED", exact: true })
      .click();
    assert.equal(
      await page.getByLabel("Circuit description").inputValue(),
      "Blink a single LED",
    );
    await page
      .getByRole("button", { name: "Generate circuit", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Test Blink", exact: true })
      .waitFor();
    await page.getByText("Saved and verified", { exact: false }).waitFor();
    assert.match(
      await page
        .getByRole("link", { name: "Open in Tinkercad" })
        .getAttribute("href"),
      /MockFixture/,
    );
    await page.getByRole("button", { name: "Logs", exact: true }).click();
    await page
      .getByText("Waiting for Tinkercad to acknowledge edits.", { exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Arduino Code", exact: true })
      .click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Arduino code", exact: true }).click();
    assert.equal((await download).suggestedFilename(), "circuit.ino");
    await page.getByRole("link", { name: "Project History" }).click();
    await page.getByRole("link", { name: /Test Blink/ }).waitFor();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByLabel("Gemini model").fill("mock-next");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    assert.equal(queue.settings().model, "mock-next");
    await page.getByLabel("Theme").selectOption("light");
    assert.equal(
      await page.locator("html").getAttribute("data-theme"),
      "light",
    );
    await page.getByRole("link", { name: "New Circuit", exact: true }).click();
    await page
      .getByLabel("Circuit description")
      .fill("Build an unsupported fixture");
    await page
      .getByRole("button", { name: "Generate circuit", exact: true })
      .click();
    await page
      .getByText("This fixture is unsupported.", { exact: true })
      .first()
      .waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(home);
    await page
      .getByRole("button", { name: "Generate circuit", exact: true })
      .waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    assert.deepEqual(exceptions, []);
  } finally {
    await browser?.close();
    await new Promise((resolveClose) => server.close(resolveClose));
    queue.close();
    await rm(dir, { recursive: true, force: true });
  }
});
