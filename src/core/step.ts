// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Runs a mode of step.mjs through a runner. */

import { run } from "./run.ts";
import { stdin } from "./runner.ts";
import { runnerPrompt } from "./runnerPrompt.ts";

/** The path of step.mjs. */
const place = { tool: "" };

/**
 * Sets where step.mjs is. Call it before the first step.
 *
 * @param tool - the path of step.mjs
 */
export function setSteps(tool: string) {
  place.tool = tool;
}

/**
 * Has a runner run one mode of step.mjs with its input on stdin.
 *
 * @param label - the display label of the call
 * @param mode - the mode of the tool
 * @param input - the input of the mode
 * @param opts - the progress group and the form of the reply, and whether the step is a heavy one
 * @returns the reply of the mode, or null when the runner gave no answer
 */
export function runStep<const S extends object>(
  label: string,
  mode: string,
  input: unknown,
  opts: { schema: S; phase?: string; exec?: boolean },
) {
  const command = `node ${place.tool} ${mode}${stdin("STEP_JSON", input)}`;

  return run("haiku", runnerPrompt(command), { label, role: "runner", ...opts });
}
