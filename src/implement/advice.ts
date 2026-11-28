// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ADVICE_SCHEMA, advise as askAdviser, call, oneFile, run } from "#core";

import { DIR, REPO } from "./config.ts";
import { args } from "./input.ts";
import { readList, readingText } from "./reading.ts";
import { GIT_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/** One adviser call, as ADVICE.md records it. */
export interface AdviceEntry {
  /** The unit or stage it was for. */
  unit: string;
  /** Who asked. */
  asker: string;
  /** The kind of fact asked for. */
  kind: string;
  /** The model of the adviser. */
  model: string;
  /** The question. */
  question: string;
  /** The advice. */
  advice: string;
  /** What the advice rests on. */
  basis: string;
}

/** The count of adviser calls of each unit or stage. */
export const adviceSeq: Record<string, number> = {};

/**
 * Has a runner append one adviser call to ADVICE.md of the artifact directory, one at a time.
 *
 * @param entry - the adviser call
 * @param n - its number for the unit or stage
 * @returns the reply of the runner, or null when it gave none
 */
export function appendAdvice(entry: AdviceEntry, n: number) {
  return oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: unit, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify(entry)}
Final reply: ok true.`,
      {
        label: `advicelog ${entry.unit} ${n}`,
        role: "runner",
        phase: "Advise",
        schema: GIT_SCHEMA,
      },
    ),
  );
}
/**
 * Serves one ask with the adviser, which edits no file. Every call is recorded for the end report
 * and appended to ADVICE.md, so that the questions can be analysed later.
 *
 * @param who - who asks
 * @param wt - the worktree the adviser works in, the project when absent
 * @param kind - the kind of fact asked for
 * @param question - the question
 * @param context - what the adviser needs to know besides
 * @param fb - the key of the feedback copy the adviser reads
 * @returns the advice, or null when the adviser gave no answer
 */
export function advise(
  who: string,
  wt: string | null | undefined,
  kind: string,
  question: string,
  context: string,
  fb: string,
) {
  return askAdviser({
    asker: who,
    question,
    ask: (model) =>
      call(
        model,
        `Work in ${wt || REPO}. You are the adviser of the implementation round of ${args.version}.
${readingText(readList("adviser", fb), fb)}
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Final reply: the schema.`,
        {
          label: `advise ${who} ${kind}`,
          role: "adviser",
          schema: ADVICE_SCHEMA,
          agentType: "Explore",
          reads: readList("adviser", fb),
          scope: fb,
        },
      ),
    record: (model, answer) => {
      const entry = { who, kind, model, reason: question, ...answer };
      report.advice.push(entry);
      const n = (adviceSeq[fb] = (adviceSeq[fb] || 0) + 1);
      return appendAdvice(
        { unit: fb, asker: who, kind, model, question, advice: entry.advice, basis: entry.basis },
        n,
      );
    },
  });
}
