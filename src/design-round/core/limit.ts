// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** At most 2 Opus agents and 1 Fable agent at once; 2 measurement runs at once (memory). */
export const limit = (n) => {
  let active = 0;
  const queue = [];
  return async (fn) => {
    if (active >= n) await new Promise((resolve) => queue.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
};
export const slots = {
  opus: limit(2),
  fable: limit(1),
  sonnet: (fn) => fn(),
  haiku: (fn) => fn(),
  measure: limit(2),
};

/**
 * ---------- decision agent ---------- Every decision and its ledger append run one at a time, so
 * two appends never pick the same id.
 */
export const oneDecision = limit(1);
