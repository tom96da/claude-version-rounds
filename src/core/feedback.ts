// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "./limit.ts";
import { run } from "./run.ts";

/**
 * The feedback copy of a design, a unit, a stage or the whole set.
 *
 * @param dir - the artifact directory
 * @param key - the design letter, the unit, the stage or "whole"
 * @returns the path of the copy
 */
export function feedbackCopy(dir: string, key: string) {
  return `${dir}/feedback/${key}.md`;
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
 * writes, and a running work keeps what it read.
 *
 * @param repo - the repository the runner works in
 * @param dir - the artifact directory, absolute or relative to the repository
 * @param key - the design letter, the unit, the stage or "whole"
 * @param phase - the phase of the caller
 * @returns why the copy was not made, or null when it was
 */
export async function copyFeedback(repo: string, dir: string, key: string, phase: string) {
  const to = feedbackCopy(dir, key);
  const r = await oneFile(() =>
    run(
      "haiku",
      `Work in ${repo}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${dir}/feedback && cp ${dir}/FEEDBACK.md ${to}`,
      { label: `feedback ${key}`, role: "runner", phase, schema: COPY_SCHEMA },
    ),
  );
  return r && r.ok ? null : `the feedback copy ${to} was not made: ${r ? r.note : "no answer"}`;
}
