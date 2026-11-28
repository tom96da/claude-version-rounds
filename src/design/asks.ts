// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../core/limit.ts";
import type { WithSchema } from "../core/run.ts";
import { count, list } from "../core/schema.ts";
import type { FromSchema } from "../core/schema.ts";
import type { ASKS } from "./advice.ts";
import { ASK_TEXT, advise } from "./advice.ts";
import type { DesignCallOptions } from "./call.ts";
import { checkedCall } from "./call.ts";
import { LIMITS } from "./config.ts";

/**
 * A call of checkedCall. With opts.asks, the designer may return "asks"; each is served by the
 * adviser and the designer continues with the advice ("write X asked" / "fix X rN asked"), at most
 * maxAskRounds times. The reply after the last round is used as it is.
 */
export const call = async <const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<DesignCallOptions, S>,
): Promise<FromSchema<S> | null> => {
  let out: FromSchema<S> | null = await checkedCall(model, prompt, opts, opts.asks ? ASK_TEXT : "");
  if (!out) return null;
  for (
    let round = 0;
    round < LIMITS.maxAskRounds && opts.asks && opts.serve !== false && count(out, "asks");
    round++
  ) {
    const answers = [];
    // the schema of the reply holds ASKS wherever opts.asks is set
    for (const a of list(out, "asks") as FromSchema<typeof ASKS>) {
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
    const next: FromSchema<S> | null = await call(
      model,
      `${prompt}\nThe adviser answered your asks (it decides nothing; you decide what the design says): ${JSON.stringify(answers)}\nContinue your task with this advice and reply with the full schema.`,
      { ...opts, label: `${m ? m[1] : opts.label} asked`, serve: false },
    );
    if (!next) break;
    out = Object.assign({}, next, {
      resolutions: [...list(out, "resolutions"), ...list(next, "resolutions")],
      openQuestions: [...list(out, "openQuestions"), ...list(next, "openQuestions")],
      rejected: [...list(out, "rejected"), ...list(next, "rejected")],
    });
  }
  if (opts.asks && opts.serve !== false && count(out, "asks"))
    log(`${opts.label}: the asks after ${LIMITS.maxAskRounds} rounds of advice are not served`);
  return out;
};
