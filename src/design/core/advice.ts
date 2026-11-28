// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { limit } from "../../core/limit.ts";
import { once } from "../../core/run.ts";
import { checkedCall } from "../call.ts";
import { ADVISER_RULES, DIR, FLOW, GOAL, REPO, chapterText } from "../config.ts";
import { READS } from "../reading.ts";

export const ASK_KINDS = args.askKinds;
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
};
export const ASK_TEXT = `\nWhen you are stuck on a fact that can be read but you could not find it, put it in "asks" (the kind, one of ${ASK_KINDS.map((k) => `"${k}"`).join(", ")}, the question and the context) and stop: an adviser reads it and you are started again with its advice.`;
export const ADVICE_SCHEMA = {
  type: "object",
  properties: { advice: { type: "string" }, basis: { type: "string" }, reads: READS },
  required: ["advice", "basis", "reads"],
};
/**
 * The adviser advises and decides nothing; it edits no file. Opus first; the same question from the
 * same asker goes to Fable. Every call is recorded for the final report (advice) and appended to
 * ADVICE.md of the artifact directory, so that the questions can be analysed later.
 */
export const adviceLog = [];
export const advised = new Set();
export const askSeq = {};
export const oneAdviceEntry = limit(1);
export const appendAdvice = (entry) =>
  oneAdviceEntry(() =>
    once(
      "haiku",
      `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: design, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify(entry)}
Final reply: ok.`,
      {
        label: `advicelog ${entry.design} ${entry.n}`,
        phase: "Advise",
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
      },
    ),
  );
export const advise = async (letter, who, kind, question, context) => {
  const key = `${who}|${String(question).trim().replace(/\s+/g, " ").toLowerCase()}`;
  const model = advised.has(key) ? "fable" : "opus";
  advised.add(key);
  const n = (askSeq[letter] = (askSeq[letter] || 0) + 1);
  const a = await checkedCall(
    model,
    `Work in ${REPO}. You are the adviser of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/adviser.md whole, then the project rules of your role: ${ADVISER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Final reply: the schema.`,
    {
      label: `ask ${letter} ${n}`,
      phase: "Advise",
      schema: ADVICE_SCHEMA,
      agentType: "Explore",
      letter,
      reads: [`${FLOW}/roles/common.md`, `${FLOW}/roles/adviser.md`, ...ADVISER_RULES, GOAL].map(
        (file) => ({ file }),
      ),
      retry: false,
    },
  );
  const entry = {
    who,
    design: letter,
    kind,
    model,
    question,
    advice: a ? a.advice : "the adviser gave no answer",
    basis: a ? a.basis : "",
  };
  adviceLog.push(entry);
  await appendAdvice({ ...entry, asker: who, n });
  return a;
};
