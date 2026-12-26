// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "./limit.ts";
import { runStep } from "./step.ts";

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

/** How many times a copy is tried. */
const COPY_TRIES = 3;

/** The reply of the runner that makes a feedback copy. */
const COPY_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" }, note: { type: "string" } },
  required: ["ok", "note"],
} as const;

/**
 * Has a runner copy the user's FEEDBACK.md to the feedback copy of a key, at the start of the
 * key's work. The agents of that work read the copy, so their reading check holds while the user
 * writes, and a running work keeps what it read. A copy that was not made goes to
 * `feedbackFailures`.
 *
 * @param key - the design letter, the unit, the stage or "whole"
 * @param phase - the phase of the caller
 */
export async function copyFor(key: string, phase: string) {
  const to = feedbackOf(key);
  let r: { ok: boolean; note: string } | null = null;
  // a copy that did not run, as a refusal of the auto mode classifier, is made again
  for (let attempt = 0; attempt < COPY_TRIES && !r?.ok; attempt++)
    r = await oneFile(() =>
      runStep(
        `feedback ${key}${attempt ? ` again ${attempt}` : ""}`,
        "copy",
        { from: `${place.dir}/FEEDBACK.md`, to },
        { schema: COPY_SCHEMA, phase },
      ),
    );
  if (!r || !r.ok)
    feedbackFailures.push({
      key,
      reason: `the feedback copy ${to} was not made: ${r ? r.note : "no answer"}`,
    });
}
