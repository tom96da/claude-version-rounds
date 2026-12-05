// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { field, STR } from "./schema.ts";
import type { FromSchema } from "./schema.ts";

/** What a Haiku returns from `usage-watch.mjs`. */
const USAGE_SCHEMA = {
  type: "object",
  properties: {
    state: { type: "string", enum: ["ok", "limit", "error", "reached", "waiting"] },
    used: { type: "integer" },
    resetAt: STR,
    note: STR,
  },
  required: ["state"],
} as const;

/** The progress group of the watch and of the wait. */
const PHASE = "Monitor";
/** Failed calls in a row after which the watch or the wait gives up. */
const GIVE_UP = 3;

let tool: string | null = null;
let threshold = 0;
/** Resolves when the session limit has reset; null while the gate is open. */
let closed: Promise<void> | null = null;

/**
 * Reads the percent of the 5-hour session at which no new agent starts: the input, then the
 * project file, then 90. 0 turns the watch off.
 *
 * @param input - the input of the Workflow call
 * @param project - the project file
 * @returns the percent
 * @throws when it is not a number from 0 to 100
 */
export function readUsageThreshold(input: object, project: object | undefined) {
  const v: unknown = field(input, "usageThreshold") ?? field(project, "usageThreshold") ?? 90;
  if (typeof v !== "number" || v < 0 || v > 100)
    throw new Error("usageThreshold is a number from 0 to 100 (0 turns the watch off)");
  return v;
}

/**
 * Sets the watch. Call it before the first agent.
 *
 * @param path - the absolute path of `usage-watch.mjs`
 * @param percent - the percent of the session at which the gate closes, 0 for no watch
 */
export function setUsageWatch(path: string, percent: number) {
  tool = path;
  threshold = percent;
}

/**
 * Waits while the gate is closed. Every agent call passes it before it takes a place.
 *
 * @returns once the gate is open
 */
export async function usageOpen() {
  while (closed) await closed;
}

/** Has a Haiku run one command of the tool, outside the limits of the round. */
function ask(label: string, command: string): Promise<FromSchema<typeof USAGE_SCHEMA> | null> {
  return agent(
    `Run this command with a Bash timeout of 600000 ms, exactly as written, and run no other command. Its last line is one JSON object: reply with that object. When it prints none, reply with state "error" and its output as "note".
${command}`,
    { label, phase: PHASE, model: "haiku", schema: USAGE_SCHEMA },
  );
}

/** Closes the gate until the session resets, with a Haiku that waits in turns. */
async function pause(resetAt: string | undefined) {
  let open = () => {};
  closed = new Promise<void>((r) => (open = r));
  let bad = 0;
  while (resetAt && bad < GIVE_UP) {
    const w = await ask("usage wait", `node ${tool} wait ${resetAt}`);
    if (w && w.state === "reached") break;
    bad = !w || w.state === "error" ? bad + 1 : 0;
  }
  closed = null;
  open();
}

/**
 * Starts the watch, which the round does not wait for: a Haiku runs the tool in turns, and when the
 * session is at the threshold the gate closes until it resets. The watch ends with the round, since
 * a script that returns ends the agents it did not wait for. It stops after repeated failures.
 */
export function startUsageWatch() {
  if (!tool || threshold <= 0) return;
  void (async () => {
    let bad = 0;
    while (bad < GIVE_UP) {
      const r = await ask("usage", `node ${tool} watch ${threshold}`);
      if (!r || r.state === "error") {
        bad++;
        continue;
      }
      bad = 0;
      if (r.state !== "limit") continue;
      log(`usage at ${r.used}% of the session: no agent starts until it resets at ${r.resetAt}`);
      await pause(r.resetAt);
      log("the session has reset: agents start again");
    }
    log(`the usage watch stopped after ${GIVE_UP} failed calls in a row`);
  })();
}
