// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "../core/limit.ts";
import { run } from "../core/run.ts";
import { DIR, REPO, SC } from "./config.ts";
import { fbOf } from "./reading.ts";
import { GIT_SCHEMA } from "./schemas.ts";
import type { Snapshot } from "./state.ts";
import { report } from "./state.ts";

/**
 * A runner copies FEEDBACK.md to <outDir>/feedback/<key>.md at the start of a unit, a PR stage or
 * the whole review: the agents of it read that copy, so their reading check holds while the owner
 * writes, and a running unit keeps what it read.
 */
export const copyFeedback = async (key: string, phase: string) => {
  const r = await oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${DIR}/feedback && cp ${DIR}/FEEDBACK.md ${fbOf(key)}`,
      { label: `feedback ${key}`, role: "runner", phase, schema: GIT_SCHEMA },
    ),
  );
  if (!r || !r.ok)
    report.unresolved.push({
      stage: key,
      id: "(feedback)",
      content: "",
      reason: `the feedback copy ${fbOf(key)} was not made: ${r ? r.note : "no answer"}`,
    });
};
/** What the tools that a runner runs print, as far as the script reads it. */
export interface ToolOutput {
  /** Whether the tool did its work. */
  ok?: boolean;
  /** Why it did not. */
  errors: string[];
  /** The free disk is below the limit after a clean. */
  stop?: boolean;
  /** The text of a stop. */
  message?: string;
  /** The id of the entry appended to the decision record. */
  entry?: string;
  /** The verdict on each item of a basis. */
  items?: { ok: boolean; item: string; reason: string }[];
  /** The new commit of each unit after a remap. */
  units?: { unit: string; new: string }[];
  /** The commit below the own commits of a line. */
  below?: string;
  /** The commit that was made or pointed at. */
  sha?: string;
  /** The subject of that commit. */
  subject?: string;
  /** The branches, worktrees and remote at the start of the run. */
  snapshot?: Snapshot;
  /** The commit deletes a path outside the files of its unit. */
  truncated?: boolean;
  /** What a clean removed. */
  removed?: string[];
  /** What a clean kept, and why. */
  kept?: unknown[];
  /** The free disk before a clean, in bytes. */
  freeBefore?: number;
  /** The free disk after a clean, in bytes. */
  freeAfter?: number;
  /** The bytes a clean removed. */
  removedBytes?: number;
  /** Every other field a tool prints. */
  [field: string]: unknown;
}
/**
 * The agent only runs unit-commit.mjs and returns its output; the script reads the JSON (as with
 * verify-basis.mjs).
 */
export const unitCommit = async (
  label: string,
  phase: string | undefined,
  cmd: string,
  input: unknown,
  tool = "unit-commit.mjs",
): Promise<ToolOutput> => {
  const r = await run(
    "haiku",
    `Work in ${REPO}. Run this command exactly as written, run no other command and edit nothing, and return its output (one JSON line), unchanged, as "note" with ok true:
node ${tool.startsWith("/") ? tool : `${SC}/${tool}`} ${cmd} <<'UNIT_JSON'
${JSON.stringify(input)}
UNIT_JSON`,
    { label, role: "runner", phase, schema: GIT_SCHEMA },
  );
  try {
    if (!r) throw new Error("no answer");
    const v: Partial<ToolOutput> = JSON.parse(String(r.note).trim().split("\n").pop() ?? "");
    return { ...v, errors: v.errors || [] };
  } catch {
    return { ok: false, errors: [`${tool} gave no JSON: ${r ? r.note : "no answer"}`] };
  }
};
