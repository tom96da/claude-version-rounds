// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ADVICE_SCHEMA, advise as askAdviser } from "../core/advice.ts";
import { call } from "../core/call.ts";
import { oneFile } from "../core/limit.ts";
import { run } from "../core/run.ts";
import { DIR, REPO } from "./config.ts";
import { args } from "./input.ts";
import { readList, readingText } from "./reading.ts";
import { GIT_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/**
 * The adviser's calls have no limit. Every call is recorded for the end report and appended to
 * ADVICE.md of the version directory by a runner, one at a time.
 */
export const adviceSeq: Record<string, number> = {};
export const advise = (
  who: string,
  wt: string | null | undefined,
  kind: string,
  question: string,
  context: string,
  fb: string,
) =>
  askAdviser({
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
      return oneFile(() =>
        run(
          "haiku",
          `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: unit, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify({ unit: fb, asker: who, kind, model, question, advice: entry.advice, basis: entry.basis })}
Final reply: ok true.`,
          { label: `advicelog ${fb} ${n}`, role: "runner", phase: "Advise", schema: GIT_SCHEMA },
        ),
      );
    },
  });
