// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runTool, stdin } from "#core";
import type { FromSchema } from "#core";

import { TOOLS } from "./config.ts";
import { CLEAN_TOOL_SCHEMA, UNIT_TOOL_SCHEMA } from "./schemas.ts";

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
 * @param before - shell commands that run before the tool, in the same command
 * @returns the JSON of the tool, or `notRun` true when the runner gave no answer
 */
export async function unitCommit(
  label: string,
  phase: string | undefined,
  cmd: string,
  input: unknown,
  before = "",
): Promise<UnitToolOutput> {
  const v = await runTool(
    label,
    `${before}node ${TOOLS}/unit-commit.mjs ${cmd}${stdin("UNIT_JSON", input)}`,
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
    `node ${TOOLS}/clean-unit.mjs${stdin("UNIT_JSON", input)}`,
    CLEAN_TOOL_SCHEMA,
    "Implement",
  );
  return v ?? { ok: false, notRun: true, errors: ["the runner of clean-unit.mjs gave no answer"] };
}
