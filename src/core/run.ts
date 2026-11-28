// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "./limit.ts";
import { slots } from "./limit.ts";
import type { FromSchema } from "./schema.ts";

/** The options of one agent call. */
export interface RunOptions extends AgentOptions {
  /** The display label of the call. */
  label: string;
  /** The JSON Schema the reply must satisfy. */
  schema: object;
  /** False keeps `run` from calling the agent again after no answer. */
  retry?: boolean;
}

/** The options of a call whose reply takes the form of `S`. */
export type WithSchema<O, S> = O & { schema: S };

/** Picks the progress group of a call from its options. */
export type PhaseOf = (opts: RunOptions) => string | undefined;

/** The phase named in the options. */
const givenPhase: PhaseOf = (opts) => opts.phase;

/**
 * Calls one agent under the limit of its model.
 *
 * @param model - the model, where `measure` runs Sonnet under the measurement limit
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @param phaseOf - picks the phase of the call, by default the one in `opts`
 * @returns the reply of the agent, or null when it gave none
 */
export function once<const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S>,
  phaseOf = givenPhase,
): Promise<FromSchema<S> | null> {
  return slots[model](() =>
    agent(prompt, { ...opts, phase: phaseOf(opts), model: model === "measure" ? "sonnet" : model }),
  );
}

/**
 * Calls one agent, and once more with " retry" at the end of its label when it gave no answer. A
 * Haiku call and a call with `retry: false` are not run again.
 *
 * @param model - the model, where `measure` runs Sonnet under the measurement limit
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @param phaseOf - picks the phase of each call, by default the one in `opts`
 * @returns the reply of the agent, or null when neither call gave one
 */
export async function run<const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S>,
  phaseOf = givenPhase,
): Promise<FromSchema<S> | null> {
  const out = await once(model, prompt, opts, phaseOf);
  if (out || model === "haiku" || opts.retry === false) return out;
  return once(model, prompt, { ...opts, label: `${opts.label} retry` }, phaseOf);
}
