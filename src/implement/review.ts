// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { call, SCORE_MIN, SECOND_OPUS_AT, isHeavy, searchText } from "#core";
import type { Model } from "#core";

import { CONFIRM_ROUNDS, DIR, GOAL, UNIT_ROUNDS } from "./config.ts";
import { decide } from "./decide.ts";
import { fixPass } from "./fix.ts";
import type { FixSite, Resolution, ReviewFinding } from "./fix.ts";
import { readList, readingText } from "./reading.ts";
import { twoFailures } from "./recovery.ts";
import { REVIEW_SCHEMA } from "./schemas.ts";
import { byKeys, report } from "./state.ts";

/** A place whose changes are reviewed and fixed. */
export interface StageContext extends FixSite {
  /** A commit, a PR, the whole version, or the join or rebase after which it runs. */
  kind: string;
  /** What is reviewed, in words. */
  diff: string;
  /** The model of the first round. */
  first: Model;
  /** What is known and diagnosed already. */
  known?: unknown;
  /** The bench table measured before the review. */
  benchState?: { file: string } | null;
  /** The paths outside the unit's files that the implementer declared. */
  declared?: unknown[];
  /** Runs the checks after a fix pass and returns their findings. */
  checkAfter?: () => Promise<ReviewFinding[]>;
}

/** The result of one review round. */
interface RoundResult {
  /** The round found nothing. */
  empty: boolean;
  /** A heavy finding changed production code, so another round follows. */
  trigger: boolean;
  /** The heavy findings. */
  heavy: ReviewFinding[];
  /** The count of findings. */
  found: number;
  /** The findings of the checks after the fix pass. */
  extra?: ReviewFinding[];
  /** The findings with the fixer's resolution, for the next round. */
  previous?: (ReviewFinding & { resolution?: string; resolutionEvidence?: string })[];
}

export function reviewPrompt(
  ctx: StageContext,
  round: number,
  model: Model,
  previous: RoundResult["previous"] | null,
) {
  return `Work in the worktree ${ctx.wt}. You review ${ctx.diff}, round ${round}, as a ${model} reviewer. You are read-only. Run git diff and git log yourself.
${readingText(readList(reviewRole(ctx, model), ctx.fb), ctx.fb)}
The design: ${ctx.design || GOAL}. ${ctx.known ? "Known and already diagnosed (do not look for the cause again): " + JSON.stringify(ctx.known) : ""}
${ctx.benchState ? "Reference data: the bench table " + ctx.benchState.file + " (medians before and after, measured before this review). It is data, not a finding by itself; use it where the numbers point at a slower or a faster way." : ""}
${ctx.kind === "commit" ? "Review only the head commit of the lane (git show HEAD); every finding names it as its commit." : ""}
${ctx.kind === "pr" ? "Every finding names a commit of this PR branch (git log " + ctx.base + "..HEAD)." : ""}
${accDeviations().length ? "Departures from the design that the decision agent accepted (never ask to undo them): " + JSON.stringify(accDeviations()) : ""}
${ctx.declared && ctx.declared.length ? "The implementer declared these paths outside the unit's files, with the reason: " + JSON.stringify(ctx.declared) : ""}
${previous ? "Findings of the round before with the resolution of the fixer and its evidence (resolutionEvidence): " + JSON.stringify(previous) + '\nFor every one of them return its state in "previous": fixed, not-fixed, rejection-ok (the evidence of the rejection convinces you) or rejection-disputed. A finding that is not fixed and a rejection that does not convince also go into the lists below as new findings.' : ""}${searchText(DIR)}
Final reply: the schema.`;
}

/**
 * The role of a reviewer, the whole reviewer for the Fable review of the whole version.
 *
 * @param ctx - the place that is reviewed
 * @param model - the model of the reviewer
 * @returns the role
 */
export function reviewRole(ctx: StageContext, model: Model) {
  return ctx.kind === "whole" && model === "fable" ? "wholeReviewer" : "reviewer";
}
/** The departures from the design that the decision agent accepted, in a stable order. */
export function accDeviations() {
  return report.designDeviations
    .filter((d) => d.accepted)
    .map((d) => ({ unit: d.unit, what: d.what, section: d.section }))
    .sort(byKeys("unit", "what"));
}
/**
 * The resolution of a finding when its fix changed production code.
 *
 * @param res - the resolutions of the fixer
 * @param id - the finding
 * @returns the resolution, or undefined
 */
export function accepted(res: Resolution[], id: string) {
  return res.find((r) => r.id === id && r.resolution === "fixed" && r.productionChanged);
}

/**
 * A claim of a reviewer about the reference behaviour (REFERENCE BEHAVIOUR of the decider's rules)
 * that no measurement answers goes to the decision agent. When the answer says that the code has to
 * change, the claim becomes a finding (score 6) for the fix pass of the same round.
 *
 * @param ctx - the stage that reviews
 * @param claim - the claim of the reviewer
 * @param id - the id the finding gets
 * @returns the finding, or null when the code needs no change
 */
export async function askClaim(
  ctx: Pick<FixSite, "label" | "design" | "fb">,
  claim: string,
  id: string,
): Promise<ReviewFinding | null> {
  const d = await decide({
    unit: ctx.label,
    design: ctx.design,
    fb: ctx.fb,
    claim: true,
    question: `A reviewer claims something about REFERENCE BEHAVIOUR (your rules name it) that no measurement answers: ${claim}. Decide what the code has to do.`,
    context: "",
  });
  report.decisions.push({
    stage: ctx.label,
    id: "(claim)",
    content: claim,
    decision: d.decision,
    basis: d.basis,
    provisional: d.provisional,
  });
  if (!d.codeChange || !d.codeChange.trim()) return null;
  return {
    id,
    content: `The decision agent decided that the code has to change to follow the behaviour of the claim "${claim}": ${d.codeChange}`,
    evidence: d.basis,
    commit:
      "(none named: take the commit of this change that touches the code, or the head commit)",
    score: SCORE_MIN,
    scoreReason: "the decision agent decided that the code has to follow the behaviour",
  };
}

/**
 * A commit is reviewed by Sonnet and the round repeats while a heavy finding changed production
 * code. A PR gets an Opus review (a second one at SECOND_OPUS_AT heavy findings), the whole version
 * a Fable review, then Sonnet confirms.
 *
 * @param ctx - the place whose changes are reviewed and fixed
 * @returns the count of heavy findings of the first round and the count of fix passes
 */
export async function reviewStage(ctx: StageContext) {
  let passes = 0;
  const open = (f: ReviewFinding, reason: string) =>
    report.unresolved.push({ stage: ctx.label, id: f.id, content: f.content, reason });
  const round = async (
    model: Model,
    n: number,
    previous: RoundResult["previous"] | null,
    extra: ReviewFinding[] = [],
  ): Promise<RoundResult> => {
    const rev = await call(model, reviewPrompt(ctx, n, model, previous), {
      reads: readList(reviewRole(ctx, model), ctx.fb),
      scope: ctx.fb,
      label: `review ${ctx.label} ${model} ${n}`,
      role: reviewRole(ctx, model) === "wholeReviewer" ? "whole-reviewer" : "reviewer",
      schema: REVIEW_SCHEMA,
      agentType: "Explore",
    });
    if (!rev) {
      report.unresolved.push({
        stage: ctx.label,
        id: "(review)",
        content: "",
        reason: `the ${model} reviewer of round ${n} gave no answer`,
      });
      await twoFailures({
        unit: ctx.fb,
        lane: ctx.lane,
        wt: ctx.wt,
        phase: ctx.phase,
        design: ctx.design,
        what: `the ${model} reviewer of round ${n} of ${ctx.label} gave no answer after its retry`,
      });
      return { empty: true, trigger: false, heavy: [], found: 0, extra };
    }
    const claimFindings: ReviewFinding[] = [];
    for (const [i, claim] of rev.unmeasured.entries()) {
      const f = await askClaim(ctx, claim, `${ctx.label}/${model}${n}/claim${i + 1}`);
      if (f) claimFindings.push(f);
    }
    const pre = (f: ReviewFinding) => ({ ...f, id: `${ctx.label}/${model}${n}/${f.id}` });
    const production = [...rev.production.map(pre), ...claimFindings, ...extra];
    const findings = [...production, ...rev.other.map(pre)];
    const heavyF = production.filter(isHeavy);
    if (!findings.length) return { empty: true, trigger: false, heavy: [], found: 0 };
    passes++;
    const { resolutions, left } = await fixPass({ ...ctx, tag: `${model}${n}` }, findings);
    const trigger = heavyF.some((f) => accepted(resolutions, f.id));
    const next = ctx.checkAfter ? await ctx.checkAfter() : [];
    return {
      extra: next,
      empty: false,
      trigger,
      heavy: heavyF,
      found: findings.length,
      previous: findings.map((f) => {
        const r: Partial<Resolution> = [...resolutions, ...left].find((x) => x.id === f.id) || {};
        return { ...f, resolution: r.resolution, resolutionEvidence: r.evidence };
      }),
    };
  };
  let r: RoundResult | undefined;
  let heavyFirst = 0;
  if (ctx.first === "sonnet") {
    let previous: RoundResult["previous"] | null = null;
    for (let n = 1; n <= UNIT_ROUNDS; n++) {
      r = await round("sonnet", n, previous);
      if (n === 1) heavyFirst = r.heavy.length;
      if (!r.trigger) return { heavyFirst, passes };
      previous = r.previous;
    }
    for (const f of r?.heavy ?? [])
      open(f, `after ${UNIT_ROUNDS} rounds the fixes of the last round were not reviewed`);
    return { heavyFirst, passes };
  }
  r = await round(ctx.first, 1, null);
  heavyFirst = r.heavy.length;
  // the findings of the last check, when no round is left to fix them, get one more fix pass
  const done = async () => {
    if (r && r.extra && r.extra.length) await fixPass({ ...ctx, tag: "checkend" }, r.extra);
    return { heavyFirst, passes };
  };
  if (r.empty) return done();
  let previous = r.previous;
  let extra = r.extra || [];
  if (ctx.first === "opus" && r.heavy.length >= SECOND_OPUS_AT) {
    r = await round("opus", 2, previous, extra);
    if (!r.empty) {
      previous = r.previous;
      extra = r.extra || [];
    }
  }
  for (let n = 1; n <= CONFIRM_ROUNDS; n++) {
    r = await round("sonnet", n, previous, extra);
    if (!r.trigger) return done();
    previous = r.previous;
    extra = r.extra || [];
  }
  for (const f of r.heavy)
    open(f, `after ${CONFIRM_ROUNDS} confirm rounds the fixes of the last round were not reviewed`);
  return done();
}
