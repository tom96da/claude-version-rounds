// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "./limit.ts";
import { run } from "./run.ts";

/** Where the feedback copies are made. */
const place = { repo: "", dir: "" };

/**
 * Sets where the feedback copies are made. Call it before the first agent.
 *
 * @param repo - the repository the runner works in
 * @param dir - the artifact directory, absolute or relative to the repository
 */
export function setFeedback(repo: string, dir: string) {
  place.repo = repo;
  place.dir = dir;
}

/** The feedback copies that were not made, with the reason. */
export const feedbackFailures: { key: string; reason: string }[] = [];

/**
 * The feedback copy that the agents of a design, a unit, a stage or the whole set read.
 *
 * @param key - the design letter, the unit, the stage or "whole"
 * @returns the path of the copy
 * @throws when no key is named
 */
export function feedbackOf(key: string | undefined) {
  if (!key) throw new Error("no feedback copy is named for this agent");
  return `${place.dir}/feedback/${key}.md`;
}

/** The reply of the runner that makes a feedback copy. */
const COPY_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" }, note: { type: "string" } },
  required: ["ok", "note"],
} as const;

/**
 * Has a runner copy the owner's FEEDBACK.md to the feedback copy of a key, at the start of the
 * key's work. The agents of that work read the copy, so their reading check holds while the owner
 * writes, and a running work keeps what it read. A copy that was not made goes to
 * `feedbackFailures`.
 *
 * @param key - the design letter, the unit, the stage or "whole"
 * @param phase - the phase of the caller
 */
export async function copyFor(key: string, phase: string) {
  const to = feedbackOf(key);
  const r = await oneFile(() =>
    run(
      "haiku",
      `Work in ${place.repo}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${place.dir}/feedback && cp ${place.dir}/FEEDBACK.md ${to}`,
      { label: `feedback ${key}`, role: "runner", phase, schema: COPY_SCHEMA },
    ),
  );
  if (!r || !r.ok)
    feedbackFailures.push({
      key,
      reason: `the feedback copy ${to} was not made: ${r ? r.note : "no answer"}`,
    });
}
