// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { isHeavy, SECOND_OPUS_AT } from "../core/findings.ts";
import type { Model } from "../core/limit.ts";
import { call } from "./asks.ts";
import { DIR, FLOW, GOAL, OPUS_ROUND, REVIEWER_RULES, WHOLE_ROUND, WHOLE_RULES } from "./config.ts";
import type { ReviewResult } from "./fix.ts";
import { wholeUnmeasured } from "./measure.ts";
import { reviewPrompt, wholePrompt } from "./prompts.ts";
import { REVIEW_SCHEMA, WHOLE_SCHEMA } from "./schemas.ts";
import type { DesignState, Finding } from "./state.ts";
import { fail, live, roundOf } from "./state.ts";

/** A finding as a reviewer gives it, before the script gives it an id. */
type ReviewItem = {
  content: string;
  evidence: string;
  design?: string;
  kind?: string;
  score?: number;
};

/**
 * Ids are given by the script: <reviewed letter or "whole">r<round>-<n>, production first, then
 * other.
 */
export const idsOf = (
  rev: { production: ReviewItem[]; other: ReviewItem[] },
  prefix: string,
  letter: string,
): Finding[] =>
  [
    ...rev.production.map((f) => ({ ...f, list: "production" as const })),
    ...rev.other.map((f) => ({ ...f, list: "other" as const })),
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
export const takePrevious = (
  st: DesignState,
  rev: { previous?: { id: string; state: string }[] },
  r: number,
) => {
  for (const p of rev.previous || []) {
    const f = st.previous.find((x) => x.id === p.id);
    if (f && p.state === "rejection-disputed")
      st.disputed.push({ round: r, id: f.id, content: f.content });
  }
  st.previous = [];
};
export const record = (st: DesignState, r: number, model: string, findings: Finding[]) => {
  const own = findings.filter((f) => f.design === st.letter);
  st.reviews++;
  st.lastReviewed = r;
  st.history.push({
    round: r,
    model,
    production: own.filter((f) => f.list === "production").length,
    heavy: own.filter(isHeavy).length,
    suggestions: own.filter((f) => f.kind === "suggestion").length,
    other: own.filter((f) => f.list === "other").length,
  });
};

/** One review of one design at its own round r. */
export async function reviewOne(
  st: DesignState,
  r: number,
  model: Model,
): Promise<ReviewResult | null> {
  const rev = await call(model, reviewPrompt(st.d, r, model, st.previous), {
    label: `review ${st.letter} r${r} ${model}`,
    role: "reviewer",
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
      findings.filter((f) => f.design === st.letter && f.list === "production" && isHeavy(f))
        .length >= SECOND_OPUS_AT;
  return { report: rev.report, findings, own: rev.unmeasured.length ? st : null };
}
/**
 * One Fable run covers every design at its round 5 in the same tick and reads the whole set. U's
 * own round 5 is a whole review again; its label keeps U's own round.
 */
export const wholeRuns: {
  designs: string[];
  report: string;
  production: number;
  other: number;
  round: number;
}[] = [];
export async function reviewWhole(
  group: DesignState[],
  tick: number,
): Promise<ReviewResult | null> {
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
      role: "whole-reviewer",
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
