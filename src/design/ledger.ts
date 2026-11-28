// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { once } from "../core/run.ts";
import type { FromSchema } from "../core/schema.ts";
import { LEDGER, REPO } from "./config.ts";
import { args } from "./input.ts";
import type { DECIDE_SCHEMA } from "./schemas.ts";
import { LEDGER_SCHEMA } from "./schemas.ts";
import type { DesignQuestion } from "./state.ts";

/** A reply of the decision agent. */
export type DecideReply = FromSchema<typeof DECIDE_SCHEMA>;

/** The count of decisions of each design. */
export const qSeq: Record<string, number> = {};
/** A decision answer, or the default when the decision agent gave none. */
export type LedgerAnswer = Pick<
  DecideReply,
  | "outcome"
  | "decision"
  | "basis"
  | "citations"
  | "measurements"
  | "provisional"
  | "importantKind"
  | "proposedStandard"
> &
  Partial<Pick<DecideReply, "approval" | "options">>;
/**
 * The cited files, lines and measurement ids are checked by verify-basis.mjs, as in the
 * implementation round; the ledger agent runs it and appends the entry. A basis that does not hold
 * makes the decision provisional.
 */
export const appendLedger = async (q: DesignQuestion, d: LedgerAnswer, label: string) => {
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
    { label, role: "runner", phase: "Decide", schema: LEDGER_SCHEMA },
  );
  if (!lg) return null;
  let v: { ok?: boolean; items?: { ok: boolean; item: string; reason: string }[] } | null = null;
  try {
    v = JSON.parse(String(lg.verify).trim().split("\n").pop() ?? "");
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
