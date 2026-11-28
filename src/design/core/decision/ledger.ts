// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { once } from "../../../core/run.ts";
import { LEDGER, REPO } from "../../config.ts";
import { LEDGER_SCHEMA } from "./schema.ts";

export const qSeq = {};
/**
 * The cited files, lines and measurement ids are checked by verify-basis.mjs, as in the
 * implementation round; the ledger agent runs it and appends the entry. A basis that does not hold
 * makes the decision provisional.
 */
export const appendLedger = async (q, d, label) => {
  const basis = JSON.stringify({
    citations: d.citations || [],
    measurements: d.measurements || [],
  });
  const lg = await once(
    "haiku",
    `Work in ${REPO}. Read only, except the one file you append to.
1. Run this command exactly as written and keep its output (one JSON line):
node ${REPO}/${args.toolsDir}/verify-basis.mjs ${REPO} <<'BASIS_JSON'
${basis}
BASIS_JSON
2. Append one entry to the decision record ${LEDGER} (create it when it does not exist): the next id (D1, D2, ... after the last one in the file), the question from design ${q.letter} (${q.kind}), the decision, the basis with each citation as file:line and each measurement id${d.provisional ? ", and the word PROVISIONAL" : ', and the word PROVISIONAL when the output of step 1 does not start with {"ok":true'}${d.outcome === "impossible" ? ', and the words IMPOSSIBLE FEATURE when the output of step 1 starts with {"ok":true, otherwise the words "IMPOSSIBILITY NOT VERIFIED: the feature stays"' : ""}${d.importantKind ? `, and the words "REPORT AFTERWARDS (important kind: ${d.importantKind})"` : ""}${d.approval === "no" ? ', and the words "REPORT AFTERWARDS (approval no)"' : ""}${(d.options || []).length ? ", the options considered " + JSON.stringify(d.options) : ""}${d.proposedStandard ? ", and the line PROPOSED STANDARD: " + JSON.stringify(d.proposedStandard) : ""}. Question: ${JSON.stringify(q.question)}. Decision: ${JSON.stringify(d.decision)}. Basis: ${JSON.stringify(d.basis)}.
Edit nothing else and run no git command. Final reply: ok, a note, the id of the entry you appended as "entry", and the output of step 1, unchanged, as "verify".`,
    { label, phase: "Decide", schema: LEDGER_SCHEMA },
  );
  if (!lg) return null;
  let v = null;
  try {
    v = JSON.parse(String(lg.verify).trim().split("\n").pop());
  } catch {}
  const items = v && Array.isArray(v.items) ? v.items : [];
  return {
    ...lg,
    basisVerified: !!(v && v.ok === true),
    unverified: v
      ? items.filter((x) => !x.ok).map((x) => `${x.item}: ${x.reason}`)
      : [`the check gave no JSON: ${lg.verify}`],
  };
};
