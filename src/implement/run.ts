// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../core/limit.ts";
import type { RunOptions, WithSchema } from "../core/run.ts";
import { run as runAgent } from "../core/run.ts";

/**
 * The phase of a call is the phase of its role; a runner call keeps the phase of the place that
 * called it.
 */
export const PHASE_OF: Record<string, string> = {
  impl: "Implement",
  review: "Review",
  audit: "Review",
  fix: "Fix",
  checks: "Check",
  wait: "Check",
  diagnose: "Check",
  commit: "Commit",
  settle: "Commit",
  fixup: "Commit",
  specs: "Commit",
  sync: "Integrate",
  integrate: "Integrate",
  measure: "Measure",
  bench: "Measure",
  decide: "Decide",
  consult: "Decide",
  advise: "Advise",
  recover: "Recover",
  discard: "Recover",
  leaveout: "Recover",
  worktree: "Setup",
};
export const phaseOf = (opts: RunOptions) =>
  opts.label === "commit list"
    ? opts.phase
    : PHASE_OF[String(opts.label).split(" ")[0]] || opts.phase;
/**
 * Calls one agent in the phase of its role, and once more when it gave no answer.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @returns the reply of the agent, or null when neither call gave one
 */
export const run = <const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S>,
) => runAgent(model, prompt, opts, phaseOf);
