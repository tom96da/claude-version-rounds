// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "./limit.ts";
import { admit } from "./limit.ts";
import type { FromSchema } from "./schema.ts";
import { usageOpen } from "./usage.ts";

/** The role of an agent, as its role file names it; a runner only runs a command. */
export type Role =
  | "writer"
  | "reconciler"
  | "reviewer"
  | "whole-reviewer"
  | "fixer"
  | "measurer"
  | "decider"
  | "adviser"
  | "units-writer"
  | "implementer"
  | "committer"
  | "integrator"
  | "diagnoser"
  | "recovery"
  | "runner";

/** The options of one agent call. */
export interface RunOptions extends AgentOptions {
  /** The display label of the call. */
  label: string;
  /** The role of the agent, which picks its phase. */
  role: Role;
  /** The phase of the place that calls a runner; the phase of any other role comes from it. */
  phase?: string;
  /** The JSON Schema the reply must satisfy. */
  schema: object;
  /** Whether the agent runs code, counted against `maxExec`; by default whether its role does. */
  exec?: boolean;
}

/** The options of a call whose reply takes the form of `S`. */
export type WithSchema<O, S> = O & { schema: S };

/** The progress group of each role. */
const ROLE_PHASES: Record<Exclude<Role, "runner">, string> = {
  writer: "Write",
  reconciler: "Reconcile",
  reviewer: "Review",
  "whole-reviewer": "Whole review",
  fixer: "Fix",
  measurer: "Measure",
  decider: "Decide",
  adviser: "Advise",
  "units-writer": "Units",
  implementer: "Implement",
  committer: "Commit",
  integrator: "Integrate",
  diagnoser: "Check",
  recovery: "Recover",
};

/** The roles that run code (builds, tests, measurements, checks, bench), set by `setExecRoles`. */
let execRoles: ReadonlySet<Role> = new Set();

/**
 * Sets the roles of the round that run code. Call it before the first agent.
 *
 * @param roles - the roles that count against maxExec
 */
export function setExecRoles(roles: Role[]) {
  execRoles = new Set(roles);
}

/**
 * The progress group of a call.
 *
 * @param opts - the options of the call
 * @returns the phase of its role, or the caller's phase for a runner
 */
export function phaseOf(opts: Pick<RunOptions, "role" | "phase">) {
  return opts.role === "runner" ? opts.phase : ROLE_PHASES[opts.role];
}

/**
 * Calls one agent under the limits of all agents, of those that run code and of its model, in the
 * phase of its role.
 *
 * @param model - the model, where `measure` runs Sonnet under the measurement limit
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @returns the reply of the agent, or null when it gave none
 */
function once<const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S>,
): Promise<FromSchema<S> | null> {
  const { exec = execRoles.has(opts.role), ...rest } = opts;
  // the gate of the usage watch comes before the places, so a call that waits holds none
  return usageOpen().then(() =>
    admit(model, exec, () =>
      agent(prompt, {
        ...rest,
        phase: phaseOf(opts),
        model: model === "measure" ? "sonnet" : model,
      }),
    ),
  );
}

/**
 * Calls one agent, and once more with " retry" at the end of its label when it gave no answer.
 * Workflow returns null both for an API error and for an agent the user skipped, so a skip is
 * retried too and a skip of the retry ends the call.
 *
 * @param model - the model, where `measure` runs Sonnet under the measurement limit
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @returns the reply of the agent, or null when neither call gave one
 */
export async function run<const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S>,
): Promise<FromSchema<S> | null> {
  const out = await once(model, prompt, opts);
  if (out !== null) return out;
  log(`${opts.label} gave no answer, so it runs once more`);
  return once(model, prompt, { ...opts, label: `${opts.label} retry` });
}
