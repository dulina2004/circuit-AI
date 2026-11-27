import type { Sample } from "../simulate.js";
import type { TestPlan } from "./validate.js";

export function observationSchedule(plan?: TestPlan) {
  const assertions = plan?.assertions ?? [];
  const ledRefs = [
    ...new Set(
      assertions.filter((a) => a.ledOn !== undefined).map((a) => a.ref),
    ),
  ];
  const blinking = new Set(
    ledRefs.filter(
      (ref) =>
        ledRefs.length === 1 &&
        !plan?.presses.length &&
        !plan?.serialContains &&
        assertions.every((a) => a.ledOn !== undefined) &&
        assertions.some((a) => a.ref === ref && a.ledOn === true) &&
        assertions.some((a) => a.ref === ref && a.ledOn === false),
    ),
  );
  const timed = assertions.filter(
    (a) => a.ledOn === undefined || !blinking.has(a.ref),
  );
  const window = Math.min(
    15_000,
    Math.max(5_000, ...assertions.map((a) => a.at_ms * 2)),
  );
  const sweep = blinking.size
    ? Array.from({ length: Math.ceil(window / 250) }, (_, i) => i * 250)
    : [];
  const samples = [
    ...new Set([
      850,
      ...(plan?.presses ?? []).map((p) => p.at_ms + p.hold_ms),
      ...timed.map((a) => a.at_ms),
      ...sweep,
    ]),
  ].sort((a, b) => a - b);
  return { assertions, blinking, timed, samples };
}

export function observe(
  schedule: ReturnType<typeof observationSchedule>,
  samples: Sample[],
) {
  const notes: string[] = [];
  const unverified: string[] = [];
  for (const ref of schedule.blinking) {
    let previous: boolean | undefined;
    let transitions = 0;
    for (const sample of samples) {
      const state = sample.leds[ref]?.on;
      if (!sample.sim_time || state === undefined) continue;
      if (previous !== undefined && state !== previous) transitions++;
      previous = state;
    }
    if (transitions >= 2)
      notes.push(
        `${ref}: observed two or more LED state changes. Blink timing was not measured.`,
      );
    else
      unverified.push(
        `${ref}: two LED state changes were not observed within the sampling window.`,
      );
  }
  for (const assertion of schedule.timed) {
    const sample = samples.find(
      (s) => s.at_ms === assertion.at_ms && s.sim_time,
    );
    if (assertion.ledOn !== undefined) {
      if (sample?.leds[assertion.ref]?.on !== assertion.ledOn)
        unverified.push(
          `${assertion.ref}: expected LED state was not observed at the ${assertion.at_ms} ms wall-clock sample.`,
        );
    } else if (assertion.servoAngle !== undefined) {
      const angle = sample?.servos[assertion.ref];
      if (angle == null || Math.abs(angle - assertion.servoAngle) > 8)
        unverified.push(
          `${assertion.ref}: expected servo angle was not observed at the ${assertion.at_ms} ms wall-clock sample.`,
        );
    }
  }
  return { notes, unverified };
}
