// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { checkedCall } from "./call.ts";
import { ASK_TEXT, advise } from "./core/advice.ts";

/**
 * A call of checkedCall. With opts.asks, the designer may return "asks"; each is served by the
 * adviser and the designer continues with the advice ("write X asked" / "fix X rN asked"), one at a
 * time, with no limit.
 */
export const call = async (model, prompt, opts) => {
  let out = await checkedCall(model, prompt, opts, opts.asks ? ASK_TEXT : "");
  if (!out) return null;
  while (opts.asks && opts.serve !== false && (out.asks || []).length) {
    const answers = [];
    for (const a of out.asks) {
      const ad = await advise(
        opts.letter,
        `designer ${opts.letter}`,
        a.kind,
        a.question,
        a.context,
      );
      answers.push({
        question: a.question,
        advice: ad ? ad.advice : "the adviser gave no answer",
        basis: ad ? ad.basis : "",
      });
    }
    const m = /^(write \S+|fix \S+ r\d+)/.exec(opts.label);
    const next = await call(
      model,
      `${prompt}\nThe adviser answered your asks (it decides nothing; you decide what the design says): ${JSON.stringify(answers)}\nContinue your task with this advice and reply with the full schema.`,
      { ...opts, label: `${m ? m[1] : opts.label} asked`, serve: false },
    );
    if (!next) break;
    out = {
      ...next,
      resolutions: [...(out.resolutions || []), ...(next.resolutions || [])],
      openQuestions: [...(out.openQuestions || []), ...(next.openQuestions || [])],
      rejected: [...(out.rejected || []), ...(next.rejected || [])],
    };
  }
  return out;
};
