import type { Page } from "playwright-core";
import {
  launch,
  getPage,
  closeBrowser,
  checkSignedIn,
  looksSignedIn,
  TINKERCAD,
} from "../browser.js";
import {
  buildCircuit,
  openCircuit,
  readCircuit,
  readSavedCircuit,
  reloadVerifiedCircuit,
  renameCircuit,
  stopSimulationIfRunning,
  waitForSave,
  zoomToFit,
} from "../editor.js";
import { simulate } from "../simulate.js";
import { observationSchedule, observe } from "./observations.js";
import type { validate, TestPlan } from "./validate.js";

type Candidate = ReturnType<typeof validate> &
  Required<Pick<ReturnType<typeof validate>, "spec" | "plan" | "attached">>;
const editorPattern =
  /^https:\/\/(?:www\.)?tinkercad\.com\/things\/([A-Za-z0-9]+)(?:-[^/?#]+)?\/editel$/;
const cleanUrl = (url: string) => url.split(/[?#]/)[0];
export function projectId(url: string) {
  return editorPattern.exec(url)?.[1];
}

export class BuildDiagnostic extends Error {}

export function createTinkercad(
  editor = {
    buildCircuit,
    readCircuit,
    readSavedCircuit,
    reloadVerifiedCircuit,
  },
) {
  let session: "unknown" | "signed_in" | "login_required" | "signing_in" =
    "unknown";
  let browser = false;
  let loginError: string | undefined;
  const observedContexts = new WeakSet();
  const login = async () => {
    session = "signing_in";
    loginError = undefined;
    try {
      await closeBrowser();
      const context = await launch(false);
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(TINKERCAD + "/dashboard", {
        waitUntil: "domcontentloaded",
      });
      await page.waitForURL((url) => looksSignedIn(url.href), {
        timeout: 10 * 60_000,
      });
      session = "signed_in";
    } catch {
      session = "login_required";
      loginError = "Manual sign-in did not finish. Check Chrome and try again.";
    } finally {
      await closeBrowser().catch(() => {});
      browser = false;
    }
  };

  async function create(
    title: string,
    record: (url: string) => void,
    signal: AbortSignal,
  ) {
    const previous = new Set<string>();
    let page: Page;
    try {
      page = await getPage();
    } catch {
      throw new Error(
        "Could not start Chrome. Check the configured browser and close other apps using the Tinkercad profile.",
      );
    }
    browser = true;
    if (!observedContexts.has(page.context())) {
      observedContexts.add(page.context());
      page.context().once("close", () => {
        browser = false;
        session = "unknown";
      });
    }
    for (const tab of page.context().pages()) {
      const id = projectId(cleanUrl(tab.url()));
      if (id) previous.add(id);
    }
    if (!(await checkSignedIn(page)).signedIn) {
      session = "login_required";
      throw new Error(
        "Tinkercad sign-in required. Open Settings and sign in through Chrome.",
      );
    }
    session = "signed_in";
    signal.throwIfAborted();
    const result = await openCircuit("new", undefined, (url) => {
      const id = projectId(url);
      if (!id || previous.has(id))
        throw new Error(
          "Could not establish a new Tinkercad project identity.",
        );
      record(url);
    });
    signal.throwIfAborted();
    if (projectId(cleanUrl(page.url())) !== projectId(result.url))
      throw new Error("The active editor changed after project creation.");
    const before = await readCircuit();
    if (before.parts.length || before.wires.length)
      throw new Error("The newly opened editor contains an existing circuit.");
    await renameCircuit(page, title);
    if (
      projectId(cleanUrl(page.url())) !== projectId(result.url) ||
      !(await waitForSave(page, 30_000, true))
    )
      throw new Error("Tinkercad did not acknowledge the new project.");
    return result.url;
  }

  async function build(
    url: string,
    candidate: Candidate,
    progress: (
      stage:
        | "placing_components"
        | "uploading_code"
        | "saving"
        | "verifying"
        | "verifying_save_timeout",
    ) => void,
  ) {
    const { plan, spec, attached } = candidate;
    const result = await editor.buildCircuit(plan, spec.code || undefined, {
      url,
      progress,
    });
    if (result.saveAcknowledged && result.errors.length)
      throw new BuildDiagnostic(result.errors.join("\n"));
    if (result.saveAcknowledged && spec.code && !result.codeSaved)
      throw new BuildDiagnostic("Arduino sketch upload failed.");
    progress(result.saveAcknowledged ? "verifying" : "verifying_save_timeout");
    let saved;
    try {
      saved = result.saveAcknowledged
        ? await editor.readCircuit()
        : await editor.readSavedCircuit(url);
    } catch (error) {
      if (result.saveAcknowledged) throw error;
      throw new Error(
        "Tinkercad did not acknowledge the save, and the separate verification tab could not read the saved design. The working tab was left intact.",
      );
    }
    const endpoint = (end: string) =>
      attached.get(end) ?? (/^[TB][+-]$/.test(end) ? end + "1" : end);
    const pair = (from: string, to: string) =>
      [endpoint(from), endpoint(to)].sort().join("|");
    const expectedWires = plan.wires.map((w) => pair(w.from, w.to)).sort();
    const actualWires = saved.wires.map((w) => pair(w.from, w.to)).sort();
    const placementMatches = plan.parts.every((p) => {
      const actual = saved.parts.find(
        (s) => s.ref === p.ref && s.did === p.did,
      );
      return (
        actual &&
        [...attached]
          .filter(([pin]) => pin.startsWith(p.ref + "."))
          .every(
            ([pin, hole]) => actual.holes[pin.slice(p.ref.length + 1)] === hole,
          )
      );
    });
    if (
      projectId(saved.url) !== projectId(url) ||
      saved.arduino !== spec.arduino ||
      saved.parts.length !== plan.parts.length ||
      !placementMatches ||
      JSON.stringify(expectedWires) !== JSON.stringify(actualWires) ||
      (spec.code && saved.code?.trimEnd() !== spec.code.trimEnd()) ||
      result.errors.length > 0
    ) {
      throw new Error(
        result.saveAcknowledged
          ? "Saved circuit readback differed from the validated parts, placement, wiring, or Arduino sketch."
          : "Tinkercad did not acknowledge the save, and the saved design did not match the build. The working tab was left intact.",
      );
    }
    if (!result.saveAcknowledged) await editor.reloadVerifiedCircuit(url);
    return saved.title;
  }

  async function runSimulation(
    url: string,
    plan: TestPlan | undefined,
    candidate: Candidate,
    signal: AbortSignal,
  ) {
    const page = await getPage();
    if (projectId(cleanUrl(page.url())) !== projectId(url))
      throw new Error("The active editor changed before simulation.");
    const schedule = observationSchedule(plan);
    const { assertions } = schedule;
    try {
      const result = await simulate(
        {
          samples: schedule.samples,
          presses: plan?.presses,
          leds: assertions
            .filter((a) => a.ledOn !== undefined)
            .map((a) => a.ref),
          servos: assertions
            .filter((a) => a.servoAngle !== undefined)
            .map((a) => a.ref),
          serial: Boolean(
            plan?.serialContains || candidate.spec.code?.includes("Serial."),
          ),
        },
        signal,
      );
      const failures: string[] = [];
      if (!result.samples.some((s) => s.sim_time))
        failures.push("Simulator clock was not observed.");
      const { notes, unverified } = observe(schedule, result.samples);
      if (plan?.serialContains && !result.serial?.includes(plan.serialContains))
        failures.push("Expected serial text was absent.");
      return {
        ...result,
        warnings: [...result.warnings, ...notes, ...unverified],
        failures,
        status: failures.length
          ? "failed"
          : unverified.length
            ? "inconclusive"
            : assertions.length || plan?.serialContains
              ? "passed"
              : "executed",
      };
    } finally {
      if (projectId(cleanUrl(page.url())) === projectId(url)) {
        await page.mouse.up().catch(() => {});
        await stopSimulationIfRunning(page).catch(() => {});
      }
    }
  }

  async function screenshot(url: string) {
    const page = await getPage();
    if (projectId(cleanUrl(page.url())) !== projectId(url))
      throw new Error("The active editor changed before screenshot capture.");
    await zoomToFit(page);
    return page.screenshot({ timeout: 10_000 });
  }

  return {
    login,
    create,
    build,
    runSimulation,
    screenshot,
    status: () => ({ session, browser, loginError }),
  };
}
