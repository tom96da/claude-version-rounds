// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { isHeavy } from "../core/findings.ts";
import { MAX_ROUNDS, WHOLE_ROUND } from "./config.ts";

export const newState = (d) => ({
  letter: d.letter,
  file: d.file,
  model: d.model,
  d,
  written: false,
  // the tick of the design's round 1
  born: 0,
  reviews: 0,
  lastReviewed: 0,
  secondOpus: false,
  // a measured result changed the specification or the approach: the design is reviewed once more
  reviewDue: false,
  // an agent edited the design or its measure requests since the last measurement pass
  dirty: false,
  // the first failure of an agent of this design (decided by the decision agent)
  unsettled: null,
  history: [],
  openQuestions: [],
  // the keys of the questions of this design that were decided and applied
  asked: {},
  // agents of this design that gave no answer after one retry, waiting for a decision
  failures: [],
  failed: [],
  capDecided: false,
  rejected: [],
  disputed: [],
  unclassified: [],
  // the findings routed to this design since its last review, each with the fixer's resolution
  previous: [],
  unmeasured: [],
});
export const absorb = (st, out) => {
  if (!out) return;
  st.dirty = true;
  // questions accumulate; decideAll skips the ones already decided for this design
  if (out.openQuestions) st.openQuestions.push(...out.openQuestions);
  if (out.rejected) st.rejected.push(...out.rejected);
};
/**
 * Only a heavy finding that the fixer accepted and fixed asks for another review. a heavy
 * unclassified finding also asks for a review, so that a reviewer classifies it.
 */
export const pending = (st) =>
  st.previous.some(
    (f) => isHeavy(f) && (f.resolution === "fixed" || f.resolution === "unclassified"),
  );
/**
 * A heavy finding is left at the end when no review confirmed its fix, or when it stayed
 * unclassified; the decision agent decides it.
 */
export const leftOf = (st) => st.previous.filter((f) => isHeavy(f) && f.resolution !== "rejected");
/**
 * An agent that failed twice is decided by the decision agent; the script never stops for it. The
 * failure of an apply call of decisions is decided but not applied again (that would loop).
 */
export const fail = (st, label) => {
  const what = `the agent of "${label}" gave no answer after one retry`;
  st.unsettled ||= what;
  st.failed.push(label);
  st.failures.push({ what, apply: !/ decisions$/.test(label) });
};

/** The state of every design, the units included once they are written. */
export const states = [];
export const live = () => states.filter((s) => s.written);
export const roundOf = (st, tick) => tick - st.born + 1;
/** A design is done once its cap has passed, or after its Fable round with nothing to review. */
export const idle = (st, tick) => {
  const r = roundOf(st, tick);
  return r > MAX_ROUNDS || (r > WHOLE_ROUND && !st.secondOpus && !st.reviewDue && !pending(st));
};
/** Requests that the project hands out to the owner (they could not be measured here) */
export const handout = [];
/** The requests that could not be measured here, waiting to become questions of kind "unmeasurable" */
export const unmeasurable = [];
