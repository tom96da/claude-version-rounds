// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { slots } from "../../core/limit.ts";

/**
 * The phase of a call is the phase of its role; a runner call keeps the phase of the place that
 * called it.
 */
export const PHASE_OF = {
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
export const phaseOf = (opts) =>
  opts.label === "commit list"
    ? opts.phase
    : PHASE_OF[String(opts.label).split(" ")[0]] || opts.phase;
export const once = (model, prompt, opts) =>
  slots[model](() =>
    agent(prompt, { ...opts, phase: phaseOf(opts), model: model === "measure" ? "sonnet" : model }),
  );
/**
 * A call that gives no answer is run once more, with " retry" at the end of its label, as in the
 * design round. A runner call (Haiku) and a call with opts.retry false (the decision agent, the
 * adviser, the measurer) are not run again.
 */
export const run = async (model, prompt, opts) => {
  const out = await once(model, prompt, opts);
  if (out || model === "haiku" || opts.retry === false) return out;
  return once(model, prompt, { ...opts, label: `${opts.label} retry` });
};
