// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runTool, stdin } from "#core";
import type { FromSchema } from "#core";

import { TOOLS } from "./config.ts";
import { CLEAN_TOOL_SCHEMA, UNIT_REQUIRED, UNIT_TOOL_SCHEMA } from "./schemas.ts";

/** What unit-commit.mjs prints. */
export type UnitToolOutput = FromSchema<typeof UNIT_TOOL_SCHEMA>;
/** What clean-unit.mjs prints. */
export type CleanOutput = FromSchema<typeof CLEAN_TOOL_SCHEMA>;

/** The units of an input whose commits an ok reply names one by one, by the mode. */
function unitsOfInput(mode: string, input: unknown) {
  const x = input as { units?: { unit: string }[]; batch?: { unit: string }[] } | null;
  if (mode === "batch") return (x?.batch ?? []).map((u) => u.unit);

  return mode === "remap" || mode === "verify" ? (x?.units ?? []).map((u) => u.unit) : [];
}

/**
 * Runs one mode of unit-commit.mjs with its input on stdin. The runner copies what the tool
 * printed, and may leave a part out: an ok reply that lacks the commit of a unit is asked for once
 * more, and a second one is a failure, so that no record stays on a commit that was replaced.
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
  const mode = cmd.split(" ")[0] ?? "";
  const required = UNIT_REQUIRED[mode] ?? [];
  const schema = { ...UNIT_TOOL_SCHEMA, required: ["ok", "errors", ...required] } as const;
  const ask = async (name: string, inp: unknown): Promise<UnitToolOutput> => {
    const v = await runTool(
      name,
      `${before}node ${TOOLS}/unit-commit.mjs ${cmd}${stdin("UNIT_JSON", inp)}`,
      schema as typeof UNIT_TOOL_SCHEMA,
      phase,
    );
    return (
      v ?? { ok: false, notRun: true, errors: ["the runner of unit-commit.mjs gave no answer"] }
    );
  };
  const lacks = (v: UnitToolOutput) =>
    v.ok
      ? unitsOfInput(mode, input).filter((id) => !v.units?.some((x) => x.unit === id && x.new))
      : [];
  const first = await ask(label, input);
  if (!lacks(first).length) return first;
  // after a remap the commits are new ones, which the tool finds by their trailers
  const x = input as { units?: { new?: string }[] };
  const again = await ask(
    `${label} copy`,
    mode === "remap" ? { ...x, units: x.units?.map((u) => ({ ...u, new: undefined })) } : input,
  );
  const left = lacks(again);
  if (!left.length) return again;

  return {
    ...again,
    ok: false,
    errors: [`the reply of the runner lacks the commits of ${left.join(", ")}`],
  };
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
    // a lane stops on stop, so the runner must copy it
    {
      ...CLEAN_TOOL_SCHEMA,
      required: ["ok", "errors", "stop"],
    } as unknown as typeof CLEAN_TOOL_SCHEMA,
    "Record",
  );
  return v ?? { ok: false, notRun: true, errors: ["the runner of clean-unit.mjs gave no answer"] };
}
