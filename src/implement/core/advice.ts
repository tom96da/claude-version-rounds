// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "../../core/limit.ts";
import { call } from "../call.ts";
import { DIR, REPO } from "../config.ts";
import { readList, readingText } from "../reading.ts";
import { run } from "../run.ts";
import { ADVICE_SCHEMA, GIT_SCHEMA } from "../schemas.ts";
import { report } from "../state.ts";

/**
 * ---------- the adviser ---------- The adviser advises and decides nothing. Its calls have no
 * limit. Opus first; a request that comes back with the same question goes to Fable. Every call is
 * recorded for the end report and appended to ADVICE.md of the version directory by a runner, one
 * at a time, as in the design round.
 */
export const advised = new Set();
export const adviceSeq = {};
export const advise = async (who, wt, kind, question, context, fb) => {
  const key = `${who}|${String(question).trim().replace(/\s+/g, " ").toLowerCase()}`;
  const model = advised.has(key) ? "fable" : "opus";
  advised.add(key);
  const a = await call(
    model,
    `Work in ${wt || REPO}. You are the adviser of the implementation round of ${args.version}.
${readingText(readList("adviser", fb), fb)}
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Final reply: the schema.`,
    {
      label: `advise ${who} ${kind}`,
      phase: "Decide",
      schema: ADVICE_SCHEMA,
      agentType: "Explore",
      retry: false,
      reads: readList("adviser", fb),
    },
  );
  const entry = {
    who,
    kind,
    model,
    reason: question,
    advice: a ? a.advice : "the adviser gave no answer",
    basis: a ? a.basis : "",
  };
  report.advice.push(entry);
  const n = (adviceSeq[fb] = (adviceSeq[fb] || 0) + 1);
  await oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: unit, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify({ unit: fb, asker: who, kind, model, question, advice: entry.advice, basis: entry.basis })}
Final reply: ok true.`,
      { label: `advicelog ${fb} ${n}`, phase: "Decide", schema: GIT_SCHEMA },
    ),
  );
  return a;
};
