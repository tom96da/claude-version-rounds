// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Advice } from "../core/advice.ts";
import { ADVICE_SCHEMA, advise as askAdviser } from "../core/advice.ts";
import { call as checkedCall } from "../core/call.ts";
import { oneFile } from "../core/limit.ts";
import { run } from "../core/run.ts";
import { ADVISER_RULES, ASK_KINDS, DIR, FLOW, GOAL, REPO, chapterText } from "./config.ts";
import { feedbackOf } from "./feedback.ts";
import { args } from "./input.ts";

export const ASKS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      kind: { enum: ASK_KINDS },
      question: { type: "string" },
      context: { type: "string" },
    },
    required: ["kind", "question", "context"],
  },
} as const;
export const ASK_TEXT = `\nWhen you are stuck on a fact that can be read but you could not find it, put it in "asks" (the kind, one of ${ASK_KINDS.map((k) => `"${k}"`).join(", ")}, the question and the context) and stop: an adviser reads it and you are started again with its advice.`;
/** The adviser's reply in the design round, with its reading list. */
const DESIGN_ADVICE_SCHEMA = ADVICE_SCHEMA;
/**
 * The adviser edits no file. Every call is recorded for the final report (advice) and appended to
 * ADVICE.md of the artifact directory, so that the questions can be analysed later.
 */
export const adviceLog: AdviceEntry[] = [];
/** The count of adviser calls of each design. */
export const askSeq: Record<string, number> = {};
/** One adviser call, for the final report. */
export interface AdviceEntry extends Advice {
  /** Who asked. */
  who: string;
  /** The design it was for. */
  design: string | undefined;
  /** The kind of fact asked for. */
  kind: string;
  /** The model of the adviser. */
  model: string;
  /** The question. */
  question: string;
}
export const appendAdvice = (entry: AdviceEntry & { asker: string; n: number }) =>
  oneFile(() =>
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
export const advise = (
  letter: string | undefined,
  who: string,
  kind: string,
  question: string,
  context: string,
) => {
  const n = (askSeq[String(letter)] = (askSeq[String(letter)] || 0) + 1);
  return askAdviser({
    asker: who,
    question,
    ask: (model) =>
      checkedCall(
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
          schema: DESIGN_ADVICE_SCHEMA,
          agentType: "Explore",
          scope: String(letter),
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
};
