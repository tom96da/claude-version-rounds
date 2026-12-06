// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { NO_ANSWER, appendText, createDecider, fan, qKey, reportReasons, searchText } from "#core";
import type { FromSchema, Model, ObjectSchema, WithSchema } from "#core";

import { advise } from "./advice.ts";
import { call } from "./asks.ts";
import type { DesignCallOptions } from "./asks.ts";
import {
  DECIDER_RULES,
  DIR,
  FIXER_RULES,
  FLOW,
  GOAL,
  LEDGER,
  MAX_ROUNDS,
  MEASURE_LOOP_MAX,
  REPO,
  SKIP_MEASURE,
  U,
  UNITS_JSON,
  chapterText,
  environmentsText,
} from "./config.ts";
import { fixCall, unrouted } from "./fix.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { measureOne, measurerHead, measurerReads } from "./measure.ts";
import { sharedQ } from "./reconcile.ts";
import { DECIDE_LAST, DECIDE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import type { DesignState } from "./state.ts";
import { leftOf, live, handout, unmeasurable } from "./state.ts";
import { unitsTried } from "./units.ts";
import { news } from "./wait.ts";

/** A question for the decision agent. */
export interface DesignQuestion {
  /** The design the question is for. */
  letter: string;
  /** Where the question comes from. */
  kind: string;
  /** The question. */
  question: string;
  /** What the decision agent needs to know besides. */
  context?: string;
  /** Whether the fixers apply the decision. */
  apply: boolean;
}

/** A reply of the decision agent. */
type DecideReply = FromSchema<typeof DECIDE_SCHEMA>;

/** An answer of the decision agent, or the default when it gave none. */
type DecideAnswer = Omit<Partial<DecideReply>, "questionKind"> & {
  questionKind?: DecideReply["questionKind"] | "";
  outcome: DecideReply["outcome"];
  decision: string;
  basis: string;
};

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
  /** Why the user reads the decision afterwards. */
  reportAfterwards: string[];
  /** The resolution of each design's fixer. */
  applied?: Record<string, string>;
}

/** The decisions of the round, in the order they were taken. */
export const decisions: DesignDecision[] = [];
/** The decisions that found a feature impossible on a verified basis. */
export const impossible: DesignDecision[] = [];
/** The decisions that the user reads afterwards, with their reasons. */
export const reportAfterwards: DesignDecision[] = [];
/** The requests of each question that were not measured, with measuring off. */
const unmeasured = new Map<string, NonNullable<DecideReply["measureRequests"]>>();
/**
 * The decision agent reads the rules of its role and its project rules; the reading is checked like
 * that of a designer.
 */
export const DECIDER_READS = [
  `${FLOW}/roles/common.md`,
  `${FLOW}/roles/decider.md`,
  ...DECIDER_RULES,
];
export function decidePrompt(
  q: DesignQuestion,
  extra: string,
  earlier: { question: string; decision: string }[],
) {
  return `Work in ${REPO}. You are the decision agent of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/decider.md whole, then the project rules of your role: ${DECIDER_RULES.join(", ")}.
The files of this version are ${DIR}/PLAN.md, the design files of ${DIR} and the decision record ${LEDGER}. ${args.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Question from design ${q.letter} (${q.kind}): ${q.question}
The goal of the round is in ${GOAL}: read it whole.${chapterText(q.letter)}
${q.context ? "Context: " + q.context : ""}
${earlier.length ? "Decisions already taken for design " + q.letter + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${extra || ""}${searchText(DIR)}
${SKIP_MEASURE ? "Measuring is off in this run, so a request for a measurement is answered without the result and you decide provisionally." : "A request for a measurement is run now and you are asked again with the result."} Name the kind of the question in "questionKind".
${appendText(`design ${q.letter} (${q.kind})`, q.question).slice(1)}
Final reply: the schema.`;
}
/** The prompt of a measurement that the decision agent asked for. */
export function measurePrompt(q: DesignQuestion, requests: unknown[], n: number) {
  return `${measurerHead}
Case: requests of the decision agent for design ${q.letter}. The requests: ${JSON.stringify(requests)}. The measure-requests file is ${DIR}/measure-requests-${q.letter}.md. Write the answers to ${DIR}/measure-results-decide${n}-${q.letter}.md.${environmentsText}
${searchText(DIR).slice(1)}
Final reply: the schema.`;
}
export function applyPrompt(d: DesignSpec, items: unknown[]) {
  return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Case: decisions of the decision agent. Read the design and ${LEDGER} whole.
The decisions, each with its id: ${JSON.stringify(items)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}
/**
 * Calls the decision agent, which reads the goal file besides the rules of its role.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the decision agent
 * @param opts - the options of the call, without its role and reading list
 * @returns the reply, or null
 */
export function askDecider<const S extends ObjectSchema>(
  model: Model,
  prompt: string,
  opts: Omit<WithSchema<DesignCallOptions, S>, "role" | "reads">,
) {
  return call(model, prompt, {
    ...opts,
    role: "decider",
    reads: [...DECIDER_READS, GOAL].map((file) => ({ file })),
  });
}
/**
 * Decides a question of a design. "advice" asks the adviser and "measure" measures for the design
 * now, or, with skipMeasure, decides provisionally without it.
 */
export const decide = createDecider<DesignQuestion, DecideAnswer, DesignDecision>({
  scope: (q) => q.letter,
  label: (q, n, round, suffix) =>
    `decide ${q.letter} ${n}${round > 0 ? ` round${round + 1}` : ""}${suffix ? ` ${suffix}` : ""}`,
  ask: (model, q, o) =>
    askDecider(model, decidePrompt(q, o.results + o.extra, o.earlier), {
      label: o.label,
      letter: q.letter,
      schema: o.last ? DECIDE_LAST : DECIDE_SCHEMA,
    }),
  fableWanted: () => true,
  needsApproval: () => false,
  advise: async (q, d) => {
    const a = await advise(
      q.letter,
      `decision ${q.letter}`,
      "code reading",
      d.adviceRequest || q.question,
      `The question: ${q.question} ${q.context || ""}`,
    );
    return `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
  },
  measure: async (q, d, n) => {
    if (SKIP_MEASURE) {
      const k = qKey(q.question);
      unmeasured.set(k, [...(unmeasured.get(k) || []), ...(d.measureRequests || [])]);
      return `\nMeasuring is off in this run: the requests ${JSON.stringify(d.measureRequests || [])} are not measured; decide provisionally without them.`;
    }
    const m = await call("measure", measurePrompt(q, d.measureRequests || [], n), {
      label: `measure ${q.letter} decide${n}`,
      role: "measurer",
      schema: MEASURE_SCHEMA,
      letter: q.letter,
      reads: measurerReads,
    });
    if (m)
      for (const x of m.notMeasured)
        if (x.handout && !handout.some((y) => y.design === q.letter && y.id === x.id))
          handout.push({ design: q.letter, id: x.id, why: x.why });
    return m
      ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, not measured ${JSON.stringify(m.notMeasured)})`
      : "\nThe measurement failed.";
  },
  fallback: { ...NO_ANSWER, designs: [] },
  from: (q) => `design ${q.letter} (${q.kind})`,
  ledgerLabel: (q, n) => `ledger ${q.letter} ${n}`,
  decisionOf: (e) => e.decision,
  toEntry: (q, d, lg) => {
    const verified = !!(lg && lg.basisVerified);
    const notMeasured = unmeasured.get(qKey(q.question)) || [];
    const noMeasure = SKIP_MEASURE && notMeasured.length > 0;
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
      // requests the decision asked for and that were not measured here (the fixer appends them to
      // the design's requests)
      measureRequests: noMeasure ? notMeasured : [],
      unverified: verified
        ? []
        : lg
          ? lg.unverified
          : ["the decision was not appended to the record"],
      importantKind: d.importantKind || "",
      questionKind: d.questionKind || "",
      approval: d.approval || "",
      options: d.options || [],
      proposedStandard: d.proposedStandard || "",
      ledger: lg ? `${LEDGER} ${lg.entry}` : null,
      reportAfterwards: [],
    };
    // the decision is applied and the user reads it at the end with the reasons ("report
    // afterwards", roles/decider.md)
    entry.reportAfterwards = reportReasons(entry.provisional, entry);
    decisions.push(entry);
    if (isImpossible) impossible.push(entry);
    if (entry.reportAfterwards.length) reportAfterwards.push(entry);
    return entry;
  },
});

/**
 * Applies decisions with the fixer of a design ("fix <letter> r<N> decisions"), the decisions of
 * other designs' questions that waited for it included.
 *
 * @param st - the design
 * @param ds - its own decisions
 */
export async function applyDecisions(st: DesignState, ds: DesignDecision[]) {
  const all = [...st.inbox.decisions.splice(0), ...ds].filter(
    (d, i, xs) => xs.findIndex((e) => e.id === d.id) === i,
  );
  if (!all.length) return;
  const items = all.map((d) => ({
    id: d.id,
    outcome: d.outcome,
    question: d.question,
    decision: d.decision,
    basis: d.basis,
    ...(d.measureRequests.length ? { measureRequests: d.measureRequests } : {}),
  }));
  const resolved = await fixCall(
    st,
    `fix ${st.letter} r${st.round} decisions`,
    applyPrompt(st.d, items),
    items,
    [LEDGER],
  );
  for (const d of all)
    (d.applied ||= {})[st.letter] = resolved.get(d.id)?.resolution || "unclassified";
}

/**
 * The questions of a set of designs: open questions of writers and fixers, agents that failed
 * twice, requests that cannot be measured here, and at the end the heavy findings left at the cap.
 * With every design (`own` false, while no lane runs) also the shared items and the findings with
 * no design. Each question is decided, all at once, then each design applies its decisions. With
 * `own`, a decision for a design outside the set waits for that design's next fix. The loop ends
 * when no new question comes back.
 *
 * @param designs - the designs whose questions are decided
 * @param final - whether the round ends, so the findings left at the cap are decided too
 * @param own - whether the set is the design of the calling lane
 * @returns whether any question was decided
 */
export async function decideFor(designs: DesignState[], final: boolean, own: boolean) {
  const mine = new Set(designs.map((s) => s.letter));
  let any = false;
  for (;;) {
    const qs: DesignQuestion[] = [];
    for (const st of designs) {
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
    for (const f of unmeasurable.filter((x) => mine.has(x.letter))) {
      unmeasurable.splice(unmeasurable.indexOf(f), 1);
      qs.push({
        letter: f.letter,
        kind: "unmeasurable",
        question: `Request ${f.id} of design ${f.letter} cannot be measured here (${f.why}). Decide how design ${f.letter} goes on without the measurement.`,
        apply: true,
      });
    }
    if (!own) {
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
    }
    if (!qs.length) return any;
    any = true;
    const toApply = new Map<DesignState, DesignDecision[]>();
    // the questions are decided at once; the same question asked twice gets one decision
    const ds = await fan(qs.map((q) => () => decide(q)));
    for (const [i, q] of qs.entries()) {
      const d = ds[i];
      if (!q.apply) continue;
      const targets = d.design === q.letter ? d.designs : [q.letter];
      for (const x of targets) {
        const st = live().find((s) => s.letter === x);
        if (!st) continue;
        if (!mine.has(x)) {
          if (!st.inbox.decisions.some((e) => e.id === d.id)) st.inbox.decisions.push(d);
          news(st);
          continue;
        }
        let dl = toApply.get(st);
        if (!dl) toApply.set(st, (dl = []));
        if (!dl.some((e) => e.id === d.id)) dl.push(d);
      }
    }
    await fan(
      [...toApply].map(
        ([st, dl]) =>
          () =>
            applyDecisions(st, dl),
      ),
    );
  }
}
/**
 * Measures a set of designs at once, then decides what the measurement and the fixers raised for
 * them, until neither has anything new. With `own`, the set is one design whose lane runs, and a
 * decision for another design waits for that design's next fix.
 *
 * @param designs - the designs
 * @param own - whether the set is the design of the calling lane
 */
export async function settle(designs: DesignState[], own: boolean) {
  for (let i = 1; MEASURE_LOOP_MAX === null || i <= MEASURE_LOOP_MAX; i++) {
    const measured = (await fan(designs.map((st) => () => measureOne(st)))).some(Boolean);
    const decided = await decideFor(designs, false, own);
    if (!measured && !decided) return;
  }
}
