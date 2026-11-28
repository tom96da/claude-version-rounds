// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { copyFeedback as copyShared } from "../core/feedback.ts";
import { runTool, stdin } from "../core/runner.ts";
import type { FromSchema } from "../core/schema.ts";
import { DIR, REPO, SC } from "./config.ts";
import { CLEAN_TOOL_SCHEMA, UNIT_TOOL_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/**
 * A runner copies FEEDBACK.md to the feedback copy of a unit, a PR stage or the whole review at its
 * start; a copy that was not made is reported.
 *
 * @param key - the unit, the stage or "whole"
 * @param phase - the phase of the caller
 */
export async function copyFeedback(key: string, phase: string) {
  const why = await copyShared(REPO, DIR, key, phase);
  if (why) report.unresolved.push({ stage: key, id: "(feedback)", content: "", reason: why });
}
/** What unit-commit.mjs prints. */
export type UnitToolOutput = FromSchema<typeof UNIT_TOOL_SCHEMA>;
/** What clean-unit.mjs prints. */
export type CleanOutput = FromSchema<typeof CLEAN_TOOL_SCHEMA>;

/**
 * Runs one mode of unit-commit.mjs with its input on stdin.
 *
 * @param label - the display label of the runner
 * @param phase - the phase of the caller
 * @param cmd - the mode and its arguments
 * @param input - the input of the mode
 * @returns the JSON of the tool, or `notRun` true when the runner gave no answer
 */
export async function unitCommit(
  label: string,
  phase: string | undefined,
  cmd: string,
  input: unknown,
): Promise<UnitToolOutput> {
  const v = await runTool(
    label,
    `node ${SC}/unit-commit.mjs ${cmd}${stdin("UNIT_JSON", input)}`,
    UNIT_TOOL_SCHEMA,
    phase,
  );
  return v ?? { ok: false, notRun: true, errors: ["the runner of unit-commit.mjs gave no answer"] };
}

/**
 * Runs clean-unit.mjs with its input on stdin.
 *
 * @param label - the display label of the runner
 * @param input - the input of the clean
 * @returns the JSON of the tool, or `notRun` true when the runner gave no answer
 */
export async function cleanUnit(label: string, input: unknown): Promise<CleanOutput> {
  const v = await runTool(
    label,
    `node ${SC}/clean-unit.mjs${stdin("UNIT_JSON", input)}`,
    CLEAN_TOOL_SCHEMA,
    "Implement",
  );
  return v ?? { ok: false, notRun: true, errors: ["the runner of clean-unit.mjs gave no answer"] };
}
