// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ADVICE_SCHEMA, advise as askAdviser, call, feedbackOf, oneFile, run } from "#core";
import type { Advice } from "#core";

import { ADVISER_RULES, DIR, FLOW, GOAL, REPO, chapterText } from "./config.ts";
import { args } from "./input.ts";

/** One adviser call, for the final report. */
export interface AdviceEntry extends Advice {
  /** Who asked. */
  who: string;
  /** The design it was for. */
  design: string;
  /** The kind of fact asked for. */
  kind: string;
  /** The model of the adviser. */
  model: string;
  /** The question. */
  question: string;
}

/** The adviser calls of the round, for the final report. */
export const adviceLog: AdviceEntry[] = [];
/** The count of adviser calls of each design. */
export const adviceSeq: Record<string, number> = {};

/**
 * Has a runner append one adviser call to ADVICE.md of the artifact directory, one at a time.
 *
 * @param entry - the adviser call, with who asked and its number
 * @returns the reply of the runner, or null when it gave none
 */
export function appendAdvice(entry: AdviceEntry & { asker: string; n: number }) {
  return oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: design, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify(entry)}
Final reply: ok.`,
      {
        label: `advicelog ${entry.design} ${entry.n}`,
        role: "runner",
        phase: "Advise",
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
      },
    ),
  );
}
/**
 * Serves one ask with the adviser, which edits no file. Every call is recorded for the final report
 * and appended to ADVICE.md, so that the questions can be analysed later.
 *
 * @param letter - the design the ask is for, or "whole"
 * @param who - who asks
 * @param kind - the kind of fact asked for
 * @param question - the question
 * @param context - what the adviser needs to know besides
 * @returns the advice, or null when the adviser gave no answer
 */
export function advise(
  letter: string,
  who: string,
  kind: string,
  question: string,
  context: string,
) {
  const n = (adviceSeq[letter] = (adviceSeq[letter] || 0) + 1);
  return askAdviser({
    asker: who,
    question,
    ask: (model) =>
      call(
        model,
        `Work in ${REPO}. You are the adviser of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/adviser.md whole, then the project rules of your role: ${ADVISER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Follow the active entries of the owner's feedback in ${feedbackOf(letter)}.
Final reply: the schema.`,
        {
          label: `ask ${letter} ${n}`,
          role: "adviser",
          schema: ADVICE_SCHEMA,
          agentType: "Explore",
          scope: letter,
          reads: [
            `${FLOW}/roles/common.md`,
            `${FLOW}/roles/adviser.md`,
            ...ADVISER_RULES,
            GOAL,
            feedbackOf(letter),
          ].map((file) => ({ file })),
        },
      ),
    record: (model, answer) => {
      const entry: AdviceEntry = { who, design: letter, kind, model, question, ...answer };
      adviceLog.push(entry);
      return appendAdvice({ ...entry, asker: who, n });
    },
  });
}
