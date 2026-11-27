import { z } from "zod";
import { findPart, UNO_PINS } from "../catalog.js";
import { CircuitSpecSchema, HOLE_RE, RAIL_RE, planCircuit } from "../spec.js";
import type { testPlan } from "./gemini.js";

export type TestPlan = z.infer<typeof testPlan>;
export type Issue = {
  stage: "schema" | "layout" | "electrical" | "code" | "simulation";
  message: string;
};
const rows: Record<string, number> = {
  j: -55,
  i: -45,
  h: -35,
  g: -25,
  f: -15,
  e: 15,
  d: 25,
  c: 35,
  b: 45,
  a: 55,
};
const colors = new Set([
  "black",
  "red",
  "orange",
  "yellow",
  "green",
  "turquoise",
  "blue",
  "purple",
  "pink",
  "brown",
]);
const strictSpec = CircuitSpecSchema.strict().extend({
  parts: CircuitSpecSchema.shape.parts
    .unwrap()
    .element.strict()
    .array()
    .max(60)
    .default([]),
  wires: z
    .array(
      z.union([
        z.tuple([z.string(), z.string()]),
        z
          .object({
            from: z.string(),
            to: z.string(),
            color: z.string().optional(),
          })
          .strict(),
      ]),
    )
    .max(150)
    .default([]),
});

export function validate(input: unknown, test?: TestPlan) {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const add = (stage: Issue["stage"], message: string) =>
    errors.push({ stage, message });
  const parsed = strictSpec.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      add("schema", issue.path.join(".") + ": " + issue.message);
    return { errors, warnings };
  }
  const spec = parsed.data;
  const parts = new Map(spec.parts.map((p) => [p.ref, findPart(p.type)]));
  for (const p of spec.parts) {
    if (
      p.raw ||
      p.ref.length > 40 ||
      ["__proto__", "prototype", "constructor"].includes(p.ref)
    )
      add(
        "schema",
        `${p.ref}: use a short, safe ref and friendly properties only`,
      );
    const props = p.props ?? {};
    if (
      props.ohms !== undefined &&
      (typeof props.ohms !== "number" ||
        props.ohms <= 0 ||
        props.ohms > 10_000_000)
    )
      add("schema", `${p.ref}: invalid resistance`);
    if (
      props.color !== undefined &&
      !/^(red|green|yellow|orange|blue|white)$/.test(String(props.color))
    )
      add("schema", `${p.ref}: invalid LED color`);
    if (
      props.distance_cm !== undefined &&
      (typeof props.distance_cm !== "number" ||
        props.distance_cm < 2 ||
        props.distance_cm > 335)
    )
      add("schema", `${p.ref}: distance must be 2–335 cm`);
    if (!p.free && parts.get(p.ref)?.id === "battery-9v")
      add("layout", `${p.ref}: place the 9 V battery off-board`);
    if (
      p.free &&
      (parts.get(p.ref)?.id !== "battery-9v" ||
        Math.abs(p.free.x) > 1600 ||
        Math.abs(p.free.y) > 800)
    )
      add(
        "layout",
        `${p.ref}: free placement is limited to a nearby 9 V battery`,
      );
  }
  if (errors.length) return { errors, warnings };
  let plan;
  try {
    plan = planCircuit(spec);
  } catch (error) {
    add("schema", (error as Error).message);
    return { errors, warnings };
  }

  const roots = new Map<string, string>();
  function root(key: string): string {
    const parent = roots.get(key);
    if (!parent) return key;
    const leader = root(parent);
    roots.set(key, leader);
    return leader;
  }
  function join(a: string, b: string) {
    const first = root(a),
      second = root(b);
    if (first !== second) roots.set(first, second);
  }
  function contact(end: string) {
    const hole = HOLE_RE.exec(end);
    if (hole) return hole[1] + (hole[2] <= "e" ? "lower" : "upper");
    return RAIL_RE.exec(end)?.[1] ?? end;
  }

  join("uno.GND1", "uno.GND2");
  join("uno.GND1", "uno.GND3");
  join("uno.A4", "uno.SDA");
  join("uno.A5", "uno.SCL");
  const occupied = new Map<string, string>();
  const attached = new Map<string, string>();
  const positions = new Set<string>();
  for (const p of plan.parts) {
    const part = parts.get(p.ref)!;
    if (p.free) {
      const position = JSON.stringify(p.free);
      if (positions.has(position))
        add("layout", `${p.ref}: free placement overlaps another part`);
      positions.add(position);
      continue;
    }
    const anchor = HOLE_RE.exec(p.at!);
    if (!anchor) {
      add("layout", `${p.ref}: use a terminal-strip hole as the anchor`);
      continue;
    }
    const [ax, ay] = part.pins[p.pin!];
    for (const angle of p.angle === undefined ? [0, 90, 180, 270] : [p.angle]) {
      const rotation = (angle * Math.PI) / 180;
      const holes = Object.entries(part.pins).map(([pin, [x, y]]) => {
        const col = Math.round(
          Number(anchor[1]) +
            (x - ax) * Math.cos(rotation) -
            (y - ay) * Math.sin(rotation),
        );
        const rowY =
          rows[anchor[2]] +
          10 * ((x - ax) * Math.sin(rotation) + (y - ay) * Math.cos(rotation));
        const row = Object.keys(rows).find(
          (key) => Math.abs(rows[key] - rowY) < 0.01,
        );
        return {
          pin: p.ref + "." + pin,
          hole: row && col >= 1 && col <= 30 ? col + row : "",
        };
      });
      if (holes.some((entry) => !entry.hole)) continue;
      p.angle = angle;
      for (const { pin, hole } of holes) {
        if (occupied.has(hole))
          add("layout", `${pin} overlaps ${occupied.get(hole)} at ${hole}`);
        occupied.set(hole, pin);
        attached.set(pin, hole);
        join(pin, contact(hole));
      }
      break;
    }
    if (!attached.has(p.ref + "." + p.pin))
      add(
        "layout",
        `${p.ref}: terminals do not fit at ${p.at} with the selected rotation`,
      );
    if (part.id === "pushbutton") {
      join(p.ref + ".1", p.ref + ".2");
      join(p.ref + ".3", p.ref + ".4");
    }
  }
  for (const wire of plan.wires) {
    if (wire.color && !colors.has(wire.color))
      add("schema", "Unsupported wire color: " + wire.color);
    join(contact(wire.from), contact(wire.to));
  }

  const ground = root("uno.GND1"),
    volts = root("uno.5V"),
    lowVolts = root("uno.3V3");
  if (ground === volts || ground === lowVolts || volts === lowVolts)
    add("electrical", "Direct short between Uno supply rails or ground");
  const signals = UNO_PINS.filter((p) => /^[DA]\d+$/.test(p));
  const outputs = new Map<string, string>();
  for (const pin of signals) {
    const net = root("uno." + pin);
    if ([ground, volts, lowVolts].includes(net))
      add("electrical", `Uno ${pin} is hard-wired to a fixed supply or ground`);
    if (outputs.has(net))
      add(
        "electrical",
        `Conflicting Uno pin connections on ${pin} and ${outputs.get(net)}`,
      );
    outputs.set(net, pin);
  }

  const supplyPairs: Record<string, [string, string]> = {
    servo: ["Power", "Ground"],
    ultrasonic: ["pos", "neg"],
    tmp36: ["Vcc", "Gnd"],
    pir: ["vcc", "gnd"],
    "ir-receiver": ["Vcc", "Gnd"],
    "shift-register": ["Vcc", "GND"],
    "dc-motor-encoder": ["enc_vcc", "enc_gnd"],
  };
  const members = new Map<string, string[]>();
  for (const p of spec.parts)
    for (const pin of Object.keys(parts.get(p.ref)!.pins)) {
      const terminal = p.ref + "." + pin;
      const net = root(terminal);
      if (!members.has(net)) members.set(net, []);
      members.get(net)!.push(terminal);
    }
  const resistors = spec.parts.filter(
    (p) =>
      parts.get(p.ref)?.id === "resistor" && Number(p.props?.ohms ?? 0) >= 220,
  );
  const hasGround = plan.wires.some((w) =>
    [w.from, w.to].some((end) => /^uno\.GND[123]$/.test(end)),
  );
  if (spec.arduino && spec.parts.length && !hasGround)
    add("electrical", "Connect the circuit to Arduino ground");
  for (const p of spec.parts) {
    const part = parts.get(p.ref)!;
    const net = (pin: string) => root(p.ref + "." + pin);
    const pair = supplyPairs[part.id];
    if (pair && (net(pair[0]) !== volts || net(pair[1]) !== ground))
      add(
        "electrical",
        `${p.ref}: expected 5 V and common ground at ${pair.join(" / ")}`,
      );
    if (
      part.id === "battery-9v" &&
      (net("+") === net("-") ||
        [volts, lowVolts, ground].includes(net("+")) ||
        outputs.has(net("+")))
    )
      add(
        "electrical",
        `${p.ref}: 9 V battery short or unsafe supply connection`,
      );
    if (part.id.startsWith("dc-motor")) {
      const pins =
        part.id === "dc-motor" ? ["1", "2"] : ["motor_pos", "motor_neg"];
      if (pins.some((pin) => outputs.has(net(pin))))
        add(
          "electrical",
          `${p.ref}: drive the motor through a suitable driver, not an Uno GPIO`,
        );
    }
    if (part.id === "led" || part.id === "rgb-led") {
      const cathodePin = part.id === "led" ? "cathode" : "terminal-cathode";
      const cathode = net(cathodePin);
      for (const pin of Object.keys(part.pins).filter(
        (key) => key !== cathodePin,
      )) {
        const anode = net(pin);
        if (
          part.id === "rgb-led" &&
          members.get(anode)?.length === 1 &&
          !outputs.has(anode) &&
          ![volts, ground, lowVolts].includes(anode)
        )
          continue;
        const source = (n: string) =>
          outputs.has(n) || [volts, lowVolts].includes(n);
        const sink = (n: string) => outputs.has(n) || n === ground;
        const series = (n: string, match: (other: string) => boolean) =>
          !source(n) &&
          n !== ground &&
          members.get(n)?.length === 2 &&
          resistors.some((r) => {
            const a = root(r.ref + ".1"),
              b = root(r.ref + ".2");
            return (a === n && match(b)) || (b === n && match(a));
          });
        if (!(
          anode !== cathode &&
          ((series(anode, source) && sink(cathode)) ||
            (source(anode) && series(cathode, sink)))
        ))
          add(
            "electrical",
            `${p.ref}.${pin}: expected a driven LED path with a dedicated series resistor of at least 220 Ω`,
          );
      }
    }
    const unused = Object.keys(part.pins).filter((pin) => {
      const n = net(pin);
      return (
        members.get(n)?.length === 1 &&
        !outputs.has(n) &&
        ![ground, volts, lowVolts].includes(n) &&
        !plan.wires.some((w) =>
          [w.from, w.to].some((end) => root(contact(end)) === n),
        )
      );
    });
    const message = `${p.ref}: check unconnected terminals ${unused.join(", ")}`;
    if (
      unused.length &&
      [
        "led",
        "resistor",
        "photoresistor",
        "servo",
        "potentiometer",
        "piezo",
        "ultrasonic",
        "tmp36",
        "pir",
      ].includes(part.id)
    )
      add("electrical", message);
    else if (unused.length) warnings.push({ stage: "electrical", message });
  }

  const code = spec.code?.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "") ?? "";
  if (
    spec.arduino &&
    !["setup", "loop"].every((name) =>
      new RegExp(`\\bvoid\\s+${name}\\s*\\(\\s*(?:void)?\\s*\\)\\s*\\{`).test(
        code,
      ),
    )
  )
    add("code", "Arduino sketches require setup() and loop() definitions");
  if (!spec.arduino && spec.code) add("code", "A sketch requires an Arduino");
  for (const [, lib] of code.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)) {
    if (!["Servo.h", "Wire.h", "SPI.h", "EEPROM.h", "Arduino.h"].includes(lib))
      add("code", "Unsupported library: " + lib);
  }
  for (const [, fn, value] of code.matchAll(
    /\b(pinMode|digitalWrite|digitalRead|analogWrite|analogRead|tone|pulseIn)\s*\(\s*(A[0-5]|\d+)\s*[,)]/g,
  )) {
    const pin = value.startsWith("A")
      ? value
      : Number(value) >= 14
        ? "A" + (Number(value) - 14)
        : fn === "analogRead"
          ? "A" + value
          : "D" + value;
    if (
      fn === "analogWrite" &&
      !["D3", "D5", "D6", "D9", "D10", "D11"].includes(pin)
    )
      add("code", pin + " does not provide Uno PWM");
    if (
      (fn === "analogRead" && !/^A[0-5]$/.test(pin)) ||
      !signals.includes(pin)
    )
      add("code", "Invalid Uno code pin: " + pin);
    else if (pin !== "D13" && !members.has(root("uno." + pin)))
      warnings.push({
        stage: "code",
        message: `${fn} references ${pin} with no detected external part`,
      });
  }
  for (const a of test?.assertions ?? [])
    if (parts.get(a.ref)?.id !== (a.ledOn !== undefined ? "led" : "servo"))
      add(
        "simulation",
        "Observation references an incompatible component: " + a.ref,
      );
  for (const p of test?.presses ?? [])
    if (parts.get(p.ref)?.id !== "pushbutton")
      add(
        "simulation",
        "Button press references an incompatible component: " + p.ref,
      );
  return { spec, plan, attached, errors, warnings };
}
