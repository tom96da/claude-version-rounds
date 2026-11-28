// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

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

/** At most 2 Opus agents, 1 Fable agent and 2 measurement runs at once. */
export const slots: Record<Model, Gate> = {
  opus: limit(2),
  fable: limit(1),
  sonnet: (fn) => fn(),
  haiku: (fn) => fn(),
  measure: limit(2),
};

/** Every decision and its ledger append run one at a time, so two appends never pick one id. */
export const oneDecision = limit(1);

/** Every file a runner writes for the script is written under this one lock. */
export const oneFile = limit(1);
