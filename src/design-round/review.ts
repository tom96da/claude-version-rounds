// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  DIR,
  FLOW,
  GOAL,
  OPUS_ROUND,
  REVIEWER_RULES,
  SECOND_OPUS_AT,
  WHOLE_ROUND,
  WHOLE_RULES,
} from "./config.ts";
import { call } from "./core/call.ts";
import { heavy } from "./core/findings.ts";
import { wholeUnmeasured } from "./measure.ts";
import { reviewPrompt, wholePrompt } from "./prompts.ts";
import { REVIEW_SCHEMA, WHOLE_SCHEMA } from "./schemas.ts";
import { fail, live, roundOf } from "./state.ts";

/**
 * Ids are given by the script: <reviewed letter or "whole">r<round>-<n>, production first, then
 * other.
 */
export const idsOf = (rev, prefix, letter) =>
  [
    ...rev.production.map((f) => ({ ...f, list: "production" })),
    ...rev.other.map((f) => ({ ...f, list: "other" })),
  ].map((f, i) => ({
    ...f,
    id: `${prefix}-${i + 1}`,
    design: f.design || letter,
    kind: f.kind || "finding",
  }));
/**
 * The reviewer's state of each previous finding; a disputed rejection is also listed again as a new
 * finding by the reviewer.
 */
export const takePrevious = (st, rev, r) => {
  for (const p of rev.previous || []) {
    const f = st.previous.find((x) => x.id === p.id);
    if (f && p.state === "rejection-disputed")
      st.disputed.push({ round: r, id: f.id, content: f.content });
  }
  st.previous = [];
};
export const record = (st, r, model, findings) => {
  const own = findings.filter((f) => f.design === st.letter);
  st.reviews++;
  st.lastReviewed = r;
  st.history.push({
    round: r,
    model,
    production: own.filter((f) => f.list === "production").length,
    heavy: own.filter(heavy).length,
    suggestions: own.filter((f) => f.kind === "suggestion").length,
    other: own.filter((f) => f.list === "other").length,
  });
};

/** One review of one design at its own round r. */
export async function reviewOne(st, r, model) {
  const rev = await call(model, reviewPrompt(st.d, r, model, st.previous), {
    label: `review ${st.letter} r${r} ${model}`,
    phase: "Review",
    schema: REVIEW_SCHEMA,
    letter: st.letter,
    reads: [
      `${FLOW}/roles/common.md`,
      `${FLOW}/roles/reviewer.md`,
      ...REVIEWER_RULES,
      GOAL,
      `${DIR}/${st.file}`,
    ].map((file) => ({ file })),
  });
  st.secondOpus = false;
  st.reviewDue = false;
  if (!rev) {
    fail(st, `review ${st.letter} r${r} ${model}`);
    return null;
  }
  const findings = idsOf(rev, `${st.letter}r${r}`, st.letter);
  takePrevious(st, rev, r);
  record(st, r, model, findings);
  if (r >= OPUS_ROUND) st.unmeasured.push(...rev.unmeasured);
  // 3 or more heavy findings of the Opus round are reviewed by Opus again in the next round.
  if (model === "opus" && r === OPUS_ROUND)
    st.secondOpus =
      findings.filter((f) => f.design === st.letter && f.list === "production" && heavy(f))
        .length >= SECOND_OPUS_AT;
  return { report: rev.report, findings, own: rev.unmeasured.length ? st : null };
}
/**
 * One Fable run covers every design at its round 5 in the same tick and reads the whole set. U's
 * own round 5 is a whole review again; its label keeps U's own round.
 */
export const wholeRuns = [];
export async function reviewWhole(group, tick) {
  phase("Whole review");
  const letters = group.map((s) => s.letter);
  const report = `${DIR}/reviews/whole-fable${wholeRuns.length ? "-" + letters.join("") : ""}.md`;
  const label =
    group.length === 1
      ? `review ${letters[0]} r${roundOf(group[0], tick)} fable`
      : "whole review fable";
  const files = live()
    .map((s) => s.file)
    .join(", ");
  const rev = await call(
    "fable",
    wholePrompt(
      files,
      report,
      group.flatMap((s) => s.previous),
    ),
    {
      label,
      phase: "Whole review",
      schema: WHOLE_SCHEMA,
      letter: group.length === 1 ? letters[0] : "whole",
      owners: letters,
      reads: [
        `${FLOW}/roles/common.md`,
        `${FLOW}/roles/whole-reviewer.md`,
        ...WHOLE_RULES,
        `${DIR}/00-PLAN.md`,
        GOAL,
        ...live().map((s) => `${DIR}/${s.file}`),
      ].map((file) => ({ file })),
    },
  );
  for (const st of group) {
    st.secondOpus = false;
    st.reviewDue = false;
  }
  if (!rev) {
    for (const st of group) fail(st, label);
    return null;
  }
  const findings = idsOf(rev, `whole${letters.join("")}r${WHOLE_ROUND}`, "plan");
  for (const st of group) {
    takePrevious(st, rev, WHOLE_ROUND);
    record(st, WHOLE_ROUND, "fable", findings);
  }
  wholeUnmeasured.push(...rev.unmeasured);
  wholeRuns.push({
    designs: letters,
    report: rev.report,
    production: rev.production.length,
    other: rev.other.length,
    round: WHOLE_ROUND,
  });
  return { report, findings, own: null };
}
