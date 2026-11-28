// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * At most one Fable and two Opus agents at once, one decision at a time, MAX_HEAVY heavy jobs at
 * once, two measurement runs at once.
 */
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
 * A runner copies FEEDBACK.md to <outDir>/feedback/<key>.md at the start of a unit, a PR stage or
 * the whole review: the agents of it read that copy, so their reading check holds while the owner
 * writes, and a running unit keeps what it read. every file the script writes (the plan, a skip
 * notice, ADVICE.md, a feedback copy) is written by a runner under this one lock
 */
export const oneFile = limit(1);
export const oneDecision = limit(1);
