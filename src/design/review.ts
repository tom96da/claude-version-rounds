// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { isHeavy, SECOND_OPUS_AT } from "#core";
import type { Model } from "#core";

import { call } from "./asks.ts";
import {
  DIR,
  FLOW,
  GOAL,
  OPUS_ROUND,
  REPO,
  REVIEWER_RULES,
  TOOLS,
  U,
  UNITS_JSON,
  WHOLE_ROUND,
  WHOLE_RULES,
  chapterText,
} from "./config.ts";
import type { ReviewResult } from "./fix.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { wholeUnmeasured } from "./measure.ts";
import { REVIEW_SCHEMA, WHOLE_SCHEMA } from "./schemas.ts";
import type { DesignState, Finding, RoutedFinding } from "./state.ts";
import { fail, live } from "./state.ts";

/** A finding as a reviewer gives it, before the script gives it an id. */
interface ReviewItem {
  /** What is wrong. */
  content: string;
  /** Why it is wrong. */
  evidence: string;
  /** The letter of the design it names. */
  design?: string;
  /** A finding or a suggestion. */
  kind?: string;
  /** Frequency times severity. */
  score?: number;
}

/**
 * One Fable run covers every design written first, at its round 5, and reads the whole set. U's
 * own round 5 is a whole review again; its label keeps U's own round.
 */
export const wholeRuns: {
  designs: string[];
  report: string;
  production: number;
  other: number;
  round: number;
}[] = [];

/**
 * The definition of a finding and the score anchors are in the project rules of the reviewers. A
 * round may replace them with designs.json `criteria` (for a round whose designs are tests).
 */
export const CRITERIA_TEXT =
  typeof args.criteria === "string" && args.criteria.trim()
    ? `For this round the definition of a finding and the score anchors of the project rules are replaced by this text: ${args.criteria}`
    : "";
/** The findings of the reviews before, for a reviewer to give each a state. */
export function previousText(previous: RoutedFinding[]) {
  return previous.length
    ? `Findings of the reviews before, with the resolution of the fixer and its evidence (resolutionEvidence): ${JSON.stringify(previous)}
Return the state of every one of them in "previous" (see "Findings before" in the rules of your role).`
    : "";
}
export function reviewPrompt(
  d: DesignSpec,
  round: number,
  model: string,
  previous: RoutedFinding[],
) {
  return `Work in ${REPO}. You review ${DIR}/${d.file} (letter ${d.letter}), round ${round}, as a ${model} reviewer.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/reviewer.md whole, then the project rules of your role: ${REVIEWER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.${d.letter === U ? ` Also read ${UNITS_JSON} and check that it holds the same units, lanes, needs, titles and files as the units file, and run \`node ${TOOLS}/check-units.mjs ${UNITS_JSON}\`.` : ""}
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${DIR}/reviews/round-${round}-${d.letter}.md.
Final reply: the schema (report path, production, other, previous, unmeasured).`;
}
export function wholePrompt(files: string, report: string, previous: RoutedFinding[]) {
  return `Work in ${REPO}. You review the whole version design set once: ${files} of ${DIR}, and 00-PLAN.md.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/whole-reviewer.md whole, then the project rules of your role: ${WHOLE_RULES.join(", ")}.
The goal of the round is in ${GOAL}. ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${report}.
Final reply: the schema.`;
}

/**
 * The script gives the ids, `<reviewed letter or "whole">r<round>-<n>`, production first, then
 * other.
 *
 * @param rev - the reply of the reviewer
 * @param prefix - the start of every id
 * @param letter - the design a finding names when it names none
 * @returns the findings with their ids
 */
export function idsOf(
  rev: { production: ReviewItem[]; other: ReviewItem[] },
  prefix: string,
  letter: string,
): Finding[] {
  return [
    ...rev.production.map((f) => ({ ...f, list: "production" as const })),
    ...rev.other.map((f) => ({ ...f, list: "other" as const })),
  ].map((f, i) => ({
    ...f,
    id: `${prefix}-${i + 1}`,
    design: f.design || letter,
    kind: f.kind || "finding",
  }));
}
/**
 * The reviewer's state of each previous finding; a disputed rejection is also listed again as a new
 * finding by the reviewer.
 *
 * @param st - the design
 * @param rev - the reply of the reviewer
 * @param r - the round of the review
 */
export function takePrevious(
  st: DesignState,
  rev: { previous?: { id: string; state: string }[] },
  r: number,
) {
  for (const p of rev.previous || []) {
    const f = st.previous.find((x) => x.id === p.id);
    if (f && p.state === "rejection-disputed")
      st.disputed.push({ round: r, id: f.id, content: f.content });
  }
  st.previous = [];
}
/**
 * Records a review of a design in its history.
 *
 * @param st - the design
 * @param r - the round of the review
 * @param model - the model of the reviewer
 * @param findings - the findings of the review
 */
export function record(st: DesignState, r: number, model: string, findings: Finding[]) {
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
}

/**
 * One review of one design at its own round.
 *
 * @param st - the design
 * @param r - the round of the design
 * @param model - the model of the reviewer
 * @returns the findings and the report, or null when the reviewer gave no answer
 */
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
 * One Fable whole review of a group of designs.
 *
 * @param group - the designs the review covers
 * @returns the findings and the report, or null when the reviewer gave no answer
 */
export async function reviewWhole(group: DesignState[]): Promise<ReviewResult | null> {
  const letters = group.map((s) => s.letter);
  const report = `${DIR}/reviews/whole-fable${wholeRuns.length ? "-" + letters.join("") : ""}.md`;
  const label =
    group.length === 1 ? `review ${letters[0]} r${group[0].round} fable` : "whole review fable";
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
