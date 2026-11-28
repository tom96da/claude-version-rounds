// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { askLoop, READS, call as checkedCall, count, list } from "#core";
import type { CallOptions, Model, ObjectSchema, WithReads, WithSchema, FromSchema } from "#core";

import { advise } from "./advice.ts";
import { ASK_KINDS, LIMITS } from "./config.ts";
import { feedbackOf } from "./feedback.ts";

/** The instruction to a designer that may return "asks". */
const ASK_TEXT = `\nWhen you are stuck on a fact that can be read but you could not find it, put it in "asks" (the kind, one of ${ASK_KINDS.map((k) => `"${k}"`).join(", ")}, the question and the context) and stop: an adviser reads it and you are started again with its advice.`;

/** The options of a designer's call. */
export interface DesignCallOptions extends Omit<CallOptions, "scope"> {
  /** The letter of the design; a call without one is recorded under the key "undefined". */
  letter?: string;
  /** Whether the designer may return "asks". */
  asks?: boolean;
}

/**
 * Calls a designer and checks its reading. With opts.asks, the designer may return "asks"; each is
 * served by the adviser and the designer continues with every advice so far ("write X asked" / "fix
 * X rN asked"), at most maxAskRounds times. The reply after the last round is used as it is.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @returns the reply, with the resolutions, open questions and rejections of every round, or null
 */
export const call = async <const S extends ObjectSchema>(
  model: Model,
  prompt: string,
  opts: WithSchema<DesignCallOptions, S>,
) => {
  const base = /^(write \S+|fix \S+ r\d+)/.exec(opts.label)?.[1] ?? opts.label;
  const fb = feedbackOf(opts.letter);
  const reads = [...opts.reads, { file: fb }];
  const once = (text: string, label: string) =>
    checkedCall(
      model,
      `${text}\nFollow the active entries of the owner's feedback in ${fb}.`,
      { ...opts, reads, label, scope: String(opts.letter) },
      opts.asks ? ASK_TEXT : "",
    );
  type Reply = FromSchema<WithReads<S, typeof READS>>;
  let merged: Reply | null = null;
  const res = await askLoop<Reply>({
    ask: async (answers, round) => {
      const next =
        round === 0
          ? await once(prompt, opts.label)
          : await once(
              `${prompt}\nThe adviser answered your asks (it decides nothing; you decide what the design says): ${JSON.stringify(answers)}\nContinue your task with this advice and reply with the full schema.`,
              `${base} asked`,
            );
      if (next === null) return null;
      const prev: Reply | null = merged;
      merged =
        prev === null
          ? next
          : ({
              ...next,
              resolutions: [...list(prev, "resolutions"), ...list(next, "resolutions")],
              openQuestions: [...list(prev, "openQuestions"), ...list(next, "openQuestions")],
              rejected: [...list(prev, "rejected"), ...list(next, "rejected")],
            } as Reply);
      return merged;
    },
    asks: (out) => !!opts.asks && count(out, "asks") > 0,
    serve: async (out) => {
      const answers = [];
      // the schema of the reply holds ASKS wherever opts.asks is set
      for (const a of list(out, "asks") as { kind: string; question: string; context: string }[]) {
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
      return answers;
    },
    max: LIMITS.maxAskRounds,
  });
  if (res.limited)
    log(`${opts.label}: the asks after ${LIMITS.maxAskRounds} rounds of advice are not served`);
  return res.out ?? res.last;
};
