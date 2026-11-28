// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { field } from "./schema.ts";

/** A gate that runs a task once fewer than its limit of tasks are running. */
export type Gate = <T>(fn: () => Promise<T>) => Promise<T>;

/**
 * Builds a gate that runs at most `n` tasks at once, in the order they arrive.
 *
 * @param n - the number of tasks that may run at once
 * @returns the gate
 */
export function limit(n: number): Gate {
  let active = 0;
  const queue: Array<() => void> = [];
  return async (fn) => {
    if (active >= n) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

/** The model of an agent call; `measure` runs Sonnet under the measurement limit. */
export type Model = "opus" | "fable" | "sonnet" | "haiku" | "measure";

/** The gate of each model; `setLimits` sets the limits of Opus, Fable and the measurements. */
export const slots: Record<Model, Gate> = {
  opus: limit(2),
  fable: limit(1),
  sonnet: (fn) => fn(),
  haiku: (fn) => fn(),
  measure: limit(2),
};

/** The limits of a run that are set by the input, by the project file or by default. */
export interface Limits {
  /** The Opus agents at once. */
  maxOpus: number;
  /** The Fable agents at once. */
  maxFable: number;
  /** The measurement runs at once. */
  maxMeasure: number;
  /** The rounds of asking the adviser for one call, Infinity for no limit. */
  maxAskRounds: number;
}

/** The limits when neither the input nor the project file sets them. */
const DEFAULTS: Limits = { maxOpus: 2, maxFable: 1, maxMeasure: 3, maxAskRounds: Infinity };

/**
 * Reads the limits of a run: the input first, then the project file, then the defaults. Each one is
 * a whole number of at least 1.
 *
 * @param input - the input of the Workflow call
 * @param project - the project file
 * @returns the limits
 * @throws when a limit is not a whole number of at least 1
 */
export function readLimits(input: object, project: object | undefined): Limits {
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Limits)[]) {
    const v: unknown = field(input, k) ?? field(project, k) ?? DEFAULTS[k];
    if (v !== Infinity && (!Number.isInteger(v) || (v as number) < 1))
      throw new Error(
        `${k} is a whole number of at least 1 (the input or the project file sets it)`,
      );
    out[k] = v as number;
  }
  return out;
}

/**
 * Sets the limits of Opus, Fable and the measurements. Call it before the first agent.
 *
 * @param l - the limits
 */
export function setLimits(l: Limits) {
  slots.opus = limit(l.maxOpus);
  slots.fable = limit(l.maxFable);
  slots.measure = limit(l.maxMeasure);
}

/** Every file a runner writes for the script is written under this one lock. */
export const oneFile = limit(1);
