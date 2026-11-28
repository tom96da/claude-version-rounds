// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { formProblem, hasBasis, qKey, reportReasons } from "../core/decision.ts";
import { oneDecision } from "../core/limit.ts";
import type { Model } from "../core/limit.ts";
import type { WithSchema } from "../core/run.ts";
import { advise } from "./advice.ts";
import { call } from "./asks.ts";
import type { DesignCallOptions } from "./call.ts";
import {
  DECIDER_RULES,
  DIR,
  FLOW,
  GOAL,
  LEDGER,
  MAX_ROUNDS,
  SKIP_MEASURE,
  U,
  environmentsText,
} from "./config.ts";
import { fixCall, unrouted } from "./fix.ts";
import type { DecideReply, LedgerAnswer } from "./ledger.ts";
import { appendLedger, qSeq } from "./ledger.ts";
import { applyPrompt, decidePrompt, measurerHead, measurerReads } from "./prompts.ts";
import { sharedQ } from "./reconcile.ts";
import { DECIDE_LAST, DECIDE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import type { DesignQuestion, DesignState } from "./state.ts";
import { leftOf, live, roundOf, states, handout, unmeasurable } from "./state.ts";
import { unitsTried } from "./units.ts";

/** One decision of the round, as the fixers apply it and the final report lists it. */
export interface DesignDecision {
  /** The id, `Q<n>`. */
  id: string;
  /** The design that asked. */
  design: string;
  /** Where the question came from. */
  kind: string;
  /** The question. */
  question: string;
  /** Decided, or impossible on a verified basis. */
  outcome: "decided" | "impossible";
  /** The decision. */
  decision: string;
  /** What the decision rests on. */
  basis: string;
  /** The quoted passages of the basis. */
  citations: DecideReply["citations"];
  /** The measurements of the basis. */
  measurements: DecideReply["measurements"];
  /** The designs whose fixer applies the decision. */
  designs: string[];
  /** Whether the decision is provisional. */
  provisional: boolean;
  /** The requests the decision asked for and that were not measured here. */
  measureRequests: DecideReply["measureRequests"];
  /** The parts of the basis that did not verify. */
  unverified: string[];
  /** The important kind of the project rules that the decision changes. */
  importantKind: string;
  /** Whether the question asked for an approval, a method or a fact. */
  questionKind: string;
  /** The answer to an approval question. */
  approval: string;
  /** The options a method question considered. */
  options: DecideReply["options"];
  /** The line of a standard the decision proposes. */
  proposedStandard: string;
  /** The entry of the decision record. */
  ledger: string | null;
  /** Why the owner reads the decision afterwards. */
  reportAfterwards: string[];
  /** The resolution of each design's fixer. */
  applied?: Record<string, string>;
}

/** An answer of the decision agent, or the default when it gave none. */
type DecideAnswer = LedgerAnswer & Partial<DecideReply>;

export const decisions: DesignDecision[] = [];
export const impossible: DesignDecision[] = [];
export const reportAfterwards: DesignDecision[] = [];
export const decidedQ = new Map<string, DesignDecision>();
/**
 * Opus decides; an answer with no citation and no measurement, or a provisional one, is decided
 * again by Fable. A question asked before gets the earlier decision without a new agent. The
 * decision agent reads the rules of its role and its project rules; the reading is checked like
 * that of a designer.
 */
export const DECIDER_READS = [
  `${FLOW}/roles/common.md`,
  `${FLOW}/roles/decider.md`,
  ...DECIDER_RULES,
];
/** The goal of the design that asked is read too, when the question comes from a design */
export const askDecider = <const S extends object>(
  model: Model,
  prompt: string,
  opts: Omit<WithSchema<DesignCallOptions, S>, "role" | "reads">,
) =>
  call(model, prompt, {
    ...opts,
    role: "decider",
    reads: [...DECIDER_READS, GOAL].map((file) => ({ file })),
    retry: false,
  });
export const decide = (q: DesignQuestion) =>
  oneDecision(async () => {
    const seen = decidedQ.get(qKey(q.question));
    if (seen) return seen;
    const n = (qSeq[q.letter] = (qSeq[q.letter] || 0) + 1);
    const earlier = decisions
      .filter((x) => x.design === q.letter)
      .map((x) => ({ question: x.question, decision: x.decision }));
    // "advice" asks the adviser and "measure" measures for the design now (or, with
    // skipMeasure, decides provisionally without it); then the question is asked again, at most 3 rounds, the last one
    // can only decide.
    let d: DecideAnswer | null = null;
    let results = "";
    const measureRequests: DecideReply["measureRequests"] = [];
    let noMeasure = false;
    for (let round = 1; round <= 3; round++) {
      const last = round === 3;
      const tag = `decide ${q.letter} ${n}${round > 1 ? ` round${round}` : ""}`;
      const extra =
        results +
        (last ? '\nNo more measurement or advice: answer outcome "decided" or "impossible".' : "");
      d = await askDecider("opus", decidePrompt(q, extra, earlier), {
        label: tag,
        letter: q.letter,
        schema: last ? DECIDE_LAST : DECIDE_SCHEMA,
      });
      if (d && ["decided", "impossible"].includes(d.outcome) && (!hasBasis(d) || d.provisional)) {
        const f = await askDecider(
          "fable",
          decidePrompt(
            q,
            `${extra}\nAn Opus agent answered "${d.decision}" ${d.provisional ? "provisionally" : "without a quoted passage or a measurement"} (${d.basis}). Find the basis (read the standard or the source, or a measure-results file) and decide again.`,
            earlier,
          ),
          { label: `${tag} fable`, letter: q.letter, schema: last ? DECIDE_LAST : DECIDE_SCHEMA },
        );
        if (f) d = f;
      }
      const problem = formProblem(d, false);
      if (problem) {
        const again = await askDecider(
          "opus",
          decidePrompt(
            q,
            `${extra}\nYour answer did not take the required form: ${problem}. Answer again in that form.`,
            earlier,
          ),
          { label: `${tag} form`, letter: q.letter, schema: last ? DECIDE_LAST : DECIDE_SCHEMA },
        );
        if (again) d = again;
      }
      if (!d || ["decided", "impossible"].includes(d.outcome)) break;
      if (last) {
        d = { ...d, outcome: "decided", provisional: true };
        break;
      }
      if (d.outcome === "advice") {
        const a = await advise(
          q.letter,
          `decision ${q.letter}`,
          "code reading",
          d.adviceRequest || q.question,
          `The question: ${q.question} ${q.context || ""}`,
        );
        results += `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
        continue;
      }
      measureRequests.push(...(d.measureRequests || []));
      if (SKIP_MEASURE) {
        noMeasure = true;
        results += `\nMeasuring is off in this run: the requests ${JSON.stringify(d.measureRequests || [])} are not measured; decide provisionally without them.`;
        continue;
      }
      const m = await call(
        "measure",
        `${measurerHead}
Case: requests of the decision agent for design ${q.letter}. The requests: ${JSON.stringify(d.measureRequests || [])}. The measure-requests file is ${DIR}/measure-requests-${q.letter}.md. Write the answers to ${DIR}/measure-results-decide${n}-${q.letter}.md.${environmentsText}
Final reply: the schema.`,
        {
          label: `measure ${q.letter} decide${n}`,
          role: "measurer",
          schema: MEASURE_SCHEMA,
          letter: q.letter,
          reads: measurerReads,
          retry: false,
        },
      );
      if (m)
        for (const x of m.notMeasured)
          if (x.handout && !handout.some((y) => y.design === q.letter && y.id === x.id))
            handout.push({ design: q.letter, id: x.id, why: x.why });
      results += m
        ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, not measured ${JSON.stringify(m.notMeasured)})`
        : "\nThe measurement failed.";
    }
    // When the decision agent fails, the default is DEFAULT of its rules (provisional).
    if (!d)
      d = {
        outcome: "decided",
        decision: "no answer: follow DEFAULT of the rules of the decision agent",
        basis: "the decision agent failed",
        citations: [],
        measurements: [],
        provisional: true,
        importantKind: "",
        proposedStandard: "",
        designs: [],
      };
    const lg = await appendLedger(q, d, `ledger ${q.letter} ${n}`);
    const verified = !!(lg && lg.basisVerified);
    // "impossible" holds only on a verified basis; otherwise it is an ordinary provisional decision
    // that keeps the feature (conservative).
    const isImpossible = d.outcome === "impossible" && verified && !d.provisional;
    const entry: DesignDecision = {
      id: `Q${decisions.length + 1}`,
      design: q.letter,
      kind: q.kind,
      question: q.question,
      outcome: isImpossible ? "impossible" : "decided",
      decision:
        d.outcome === "impossible" && !isImpossible
          ? `Keep the feature as the design says (decided provisionally: a claim that it is impossible did not verify: ${d.decision})`
          : d.decision,
      basis: d.basis,
      citations: d.citations || [],
      measurements: d.measurements || [],
      // a downgraded impossibility keeps the feature, so only the asking design applies it
      designs:
        d.designs && d.designs.length && (isImpossible || d.outcome !== "impossible")
          ? d.designs
          : [q.letter],
      provisional: !!d.provisional || !verified || noMeasure || q.kind === "unmeasurable",
      // requests the decision asked for and that were not measured here (the fixer appends them to the design's requests)
      measureRequests: noMeasure ? measureRequests : [],
      unverified: verified ? [] : lg ? lg.unverified : ["the ledger agent gave no answer"],
      importantKind: d.importantKind || "",
      questionKind: d.questionKind || "",
      approval: d.approval || "",
      options: d.options || [],
      proposedStandard: d.proposedStandard || "",
      ledger: lg && lg.entry ? `${LEDGER} ${lg.entry}` : null,
      reportAfterwards: [],
    };
    // "report afterwards" (roles/decider.md): the decision is applied; the owner reads it at the end, with the reasons
    entry.reportAfterwards = reportReasons(entry.provisional, entry);
    decisions.push(entry);
    if (isImpossible) impossible.push(entry);
    if (entry.reportAfterwards.length) reportAfterwards.push(entry);
    decidedQ.set(qKey(q.question), entry);
    return entry;
  });

/**
 * The questions of a moment: open questions of writers and fixers, agents that failed twice,
 * findings with no design, and at the end the heavy findings left at the cap. Each is decided, then
 * each design's fixer applies its decisions in one call ("fix <letter> r<N> decisions"). The loop
 * ends when no new question comes back.
 */
export async function decideAll(tick: number, final: boolean) {
  let any = false;
  for (;;) {
    const qs: DesignQuestion[] = [];
    for (const st of states) {
      for (const q of st.openQuestions || []) {
        const k = qKey(q.title);
        if (st.asked[k]) continue;
        st.asked[k] = true;
        qs.push({
          letter: st.letter,
          kind: "question",
          question: q.title,
          context: q.recommendation ? "the asker recommends: " + q.recommendation : "",
          apply: true,
        });
      }
      for (const f of st.failures.splice(0))
        qs.push({
          letter: st.letter,
          kind: "failure",
          question: `${f.what}. Decide how the development of design ${st.letter} goes on without it.`,
          apply: f.apply,
        });
      if (final && st.written && !st.capDecided) {
        st.capDecided = true;
        for (const f of leftOf(st))
          qs.push({
            letter: st.letter,
            kind: "afterCap",
            question: `Finding ${f.id} (score ${f.score}) of design ${st.letter} is left at the cap of ${MAX_ROUNDS} rounds with the resolution "${f.resolution}": ${f.content} (evidence: ${f.evidence}). Decide: accept the design as it is, or apply one more fix without a further review.`,
            apply: true,
          });
      }
    }
    // A request that cannot be measured here is decided provisionally by the decision agent
    for (const f of unmeasurable.splice(0))
      qs.push({
        letter: f.letter,
        kind: "unmeasurable",
        question: `Request ${f.id} of design ${f.letter} cannot be measured here (${f.why}). Decide how design ${f.letter} goes on without the measurement.`,
        apply: true,
      });
    for (const it of sharedQ.splice(0)) {
      const owner = live().some((s) => s.letter === it.ownerProposal)
        ? it.ownerProposal
        : [...it.definedIn, ...it.neededBy].find((x) => live().some((s) => s.letter === x));
      if (!owner) continue;
      qs.push({
        letter: owner,
        kind: "shared",
        question: `Shared item "${it.name}": defined in ${it.definedIn.join(", ") || "no design"}, needed by ${it.neededBy.join(", ") || "no design"}. The reconciler proposes ${it.ownerProposal} as its owner (${it.reason}). Decide which design owns it and how the others refer to it, and name every design that changes in "designs".`,
        apply: true,
      });
    }
    // a finding that names U before U is written waits for U's writer
    for (const f of unrouted.filter((x) => x.design !== U || unitsTried)) {
      unrouted.splice(unrouted.indexOf(f), 1);
      qs.push({
        letter: f.design,
        kind: "unrouted",
        question: `Finding ${f.id} of ${f.report} names "${f.design}", which is no written design: ${f.content} (evidence: ${f.evidence}). Decide which design changes and how, or that nothing changes.`,
        apply: true,
      });
    }
    if (!qs.length) return any;
    any = true;
    const toApply = new Map<DesignState, DesignDecision[]>();
    for (const q of qs) {
      const d = await decide(q);
      if (!q.apply) continue;
      const targets = d.design === q.letter ? d.designs : [q.letter];
      for (const x of targets) {
        const st = live().find((s) => s.letter === x);
        if (!st) continue;
        let ds = toApply.get(st);
        if (!ds) toApply.set(st, (ds = []));
        if (!ds.some((e) => e.id === d.id)) ds.push(d);
      }
    }
    await parallel(
      [...toApply].map(([st, ds]) => async () => {
        const items = ds.map((d) => ({
          id: d.id,
          outcome: d.outcome,
          question: d.question,
          decision: d.decision,
          basis: d.basis,
          ...(d.measureRequests.length ? { measureRequests: d.measureRequests } : {}),
        }));
        const resolved = await fixCall(
          st,
          `fix ${st.letter} r${Math.max(0, roundOf(st, tick))} decisions`,
          applyPrompt(st.d, items),
          items,
          [LEDGER],
        );
        for (const d of ds)
          (d.applied ||= {})[st.letter] = resolved.get(d.id)?.resolution || "unclassified";
      }),
    );
  }
}
