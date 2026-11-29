// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { call } from "./asks.ts";
import { DIR, FIXER_RULES, FLOW, GOAL, REPO, U, UNITS_JSON, chapterText } from "./config.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { FIX_SCHEMA } from "./schemas.ts";
import type { DesignReply, DesignState, Finding } from "./state.ts";
import { absorb, fail, live } from "./state.ts";
import { news } from "./wait.ts";

/** The fixer's answer to one finding id. */
type Resolution = NonNullable<DesignReply["resolutions"]>[number];
/** The findings of one review run and the report they are in. */
export interface ReviewResult {
  /** The report file of the review. */
  report: string;
  /** The findings, with their ids. */
  findings: Finding[];
  /** The design whose own review left claims unmeasured. */
  own: DesignState | null;
}

/** Findings with no written design to go to, waiting for a decision. */
export const unrouted: (Finding & { report: string })[] = [];

export function fixPrompt(d: DesignSpec, reports: string[], findings: Finding[]) {
  return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: after a review. Read the design and ${reports.join(", ")} whole.
The findings your design must answer, with their ids: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}
export function classifyPrompt(d: DesignSpec, reports: string[], findings: { id: string }[]) {
  return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: when your reply left findings without a resolution. Read the design and ${reports.join(", ")} whole.
Your last reply gave no resolution for these findings: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}

/**
 * One fixer call whose reply must classify every id. The resolutions come from `resolutions`
 * alone; ids the reply leaves out go back to the same fixer once ("<label> classify"), and one
 * still missing stays unclassified.
 *
 * @param st - the design
 * @param label - the label of the call
 * @param prompt - the prompt of the fixer
 * @param items - the findings or decisions to classify, by id
 * @param reports - the files the fixer reads besides the design
 * @returns the resolution of each id the fixer classified
 */
export async function fixCall(
  st: DesignState,
  label: string,
  prompt: string,
  items: { id: string }[],
  reports: string[],
) {
  const reads = [
    `${FLOW}/roles/common.md`,
    `${FLOW}/roles/fixer.md`,
    ...FIXER_RULES,
    GOAL,
    `${DIR}/${st.file}`,
    ...reports,
  ].map((file) => ({ file }));
  const opts = {
    role: "fixer" as const,
    schema: FIX_SCHEMA,
    letter: st.letter,
    reads,
    asks: true,
  };
  const out = await call(st.model, prompt, { ...opts, label });
  if (!out) fail(st, label);
  absorb(st, out);
  const resolved = new Map<string, Resolution>();
  const take = (o: DesignReply | null) => {
    for (const r of (o && o.resolutions) || [])
      if (
        (r.resolution === "fixed" || r.resolution === "rejected") &&
        r.evidence &&
        !resolved.has(r.id)
      )
        resolved.set(r.id, r);
  };
  take(out);
  const missing = items.filter((f) => !resolved.has(f.id));
  if (missing.length) {
    const again = await call(st.model, classifyPrompt(st.d, reports, missing), {
      ...opts,
      label: `${label} classify`,
    });
    absorb(st, again);
    take(again);
  }
  return resolved;
}
/**
 * A finding goes to the inbox of the design it names, and waits for that design's next fix; a
 * design whose lane waits for news is woken.
 *
 * @param res - the findings of one review run
 */
export function route(res: ReviewResult) {
  const touched = new Set<DesignState>();
  for (const f of res.findings) {
    const st = live().find((s) => s.letter === f.design);
    if (!st) {
      unrouted.push({ report: res.report, ...f });
      continue;
    }
    st.inbox.findings.push(f);
    if (!st.inbox.reports.includes(res.report)) st.inbox.reports.push(res.report);
    touched.add(st);
  }
  // an unmeasured claim of a design's own review becomes a request of that design
  if (res.own && !res.own.inbox.reports.includes(res.report)) {
    res.own.inbox.reports.push(res.report);
    touched.add(res.own);
  }
  for (const st of touched) news(st);
}
/**
 * The findings in a design's inbox go to one fixer call, so two agents never edit one design at
 * once.
 *
 * @param st - the design
 */
export async function fixInbox(st: DesignState) {
  if (!st.inbox.findings.length && !st.inbox.reports.length) return;
  const findings = st.inbox.findings.splice(0);
  const reports = st.inbox.reports.splice(0);
  const label = `fix ${st.letter} r${st.round}`;
  const resolved = await fixCall(st, label, fixPrompt(st.d, reports, findings), findings, reports);
  for (const f of findings) {
    const res = resolved.get(f.id);
    if (!res)
      st.unclassified.push({ round: st.round, id: f.id, content: f.content, score: f.score });
    else if (res.resolution === "rejected")
      st.rejected.push({ finding: f.content, evidence: res.evidence });
    st.previous.push({
      ...f,
      resolution: res ? res.resolution : "unclassified",
      resolutionEvidence: res ? res.evidence : undefined,
    });
  }
}
