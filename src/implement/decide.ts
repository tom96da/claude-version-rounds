// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendText, call, createDecider, NO_ANSWER, reportReasons, searchText } from "#core";
import type { FromSchema } from "#core";

import { advise } from "./advice.ts";
import { BENCH_CPUS, DIR, LEDGER, PINNED, REPO, REST_CPUS } from "./config.ts";
import { heavy } from "./heavy.ts";
import { args } from "./input.ts";
import { readList, readingText } from "./reading.ts";
import { DECIDE_LAST, DECIDE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import { report, judged } from "./state.ts";

/** A question for the decision agent. */
export interface ImplementQuestion {
  /** The unit or stage that asks. */
  unit: string;
  /** The key of the feedback copy the decision agent reads. */
  fb: string;
  /** The question. */
  question: string;
  /** Where the question comes from. */
  kind?: string;
  /** What the decision agent needs to know besides. */
  context?: string;
  /** The design to read. */
  design?: string;
  /** The options the asker sees. */
  options?: string[];
  /** The question is a claim of a reviewer. */
  claim?: boolean;
}

/** A reply of the decision agent. */
type DecideReply = FromSchema<typeof DECIDE_SCHEMA>;

/** A reply of the decision agent, or the default when it gave none. */
type DecideAnswer = Omit<DecideReply, "questionKind" | "measureRequests"> & {
  questionKind: DecideReply["questionKind"] | "";
  measureRequests?: DecideReply["measureRequests"];
};

/** A decision of the run, as the place that asked applies it. */
export interface ImplementDecision {
  /** The unit or stage that asked. */
  unit: string;
  /** The question. */
  question: string;
  /** Decided, or impossible on a verified basis. */
  outcome: "decided" | "impossible";
  /** The decision. */
  decision: string;
  /** What the decision rests on. */
  basis: string;
  /** The change of the code a claim needs. */
  codeChange: string;
  /** Whether the decision is provisional. */
  provisional: boolean;
  /** High when the basis verified. */
  confidence: "high" | "low";
  /** The important kind of the project rules that the decision changes. */
  importantKind: string;
  /** The design whose purpose or specification the decision changes. */
  designChange: string;
  /** The change of the plan or of the lane that must happen before the asker goes on. */
  planChange: string;
  /** Whether the question asked for an approval, a method or a fact. */
  questionKind: string;
  /** The answer to an approval question. */
  approval: string;
  /** The options a method question considered. */
  options: DecideReply["options"];
  /** The line of a standard the decision proposes. */
  proposedStandard: string;
  /** Why the user reads the decision afterwards. */
  reportAfterwards: string[];
}

/** The prompt of the decision agent for one question. */
export function decidePrompt(
  q: ImplementQuestion,
  results: string,
  extra: string,
  earlier: { question: string; decision: string }[],
) {
  return `Work in ${REPO}. You are the decision agent of the implementation round of ${args.version}.
${readingText(readList("decider", q.fb), q.fb)}
Question from ${q.unit}${q.kind ? " (" + q.kind + ")" : ""}: ${q.question}
Context: ${q.context || ""}
The design to read: ${q.design || DIR + "/PLAN.md"}
${q.options && q.options.length ? "Options: " + q.options.join(" | ") : ""}
${earlier && earlier.length ? "Decisions already taken in this run for " + q.unit + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${results ? "Measurement results and advice so far:\n" + results : ""}
${extra || ""}${searchText(DIR)}
${q.claim ? 'This question is a claim of a reviewer: the change of the code goes in "codeChange", empty when the code already follows the behaviour.' : ""}
Name the kind of the question in "questionKind".${appendText(q.unit, q.question)}
Final reply: the schema.`;
}

/** The prompt of a measurement that the decision agent asked for. */
export function measurePrompt(requests: unknown, tag: string, fb: string) {
  return `Work in ${REPO}. You are the measurer of the implementation round of ${args.version}: the requests that a unit needs answered.
${readingText(readList("measurer", fb), fb)}
The requests: ${JSON.stringify(requests)}.${PINNED ? ` Run them under taskset -c ${REST_CPUS} (the cores ${BENCH_CPUS} are kept for the bench).` : ""}
The artifact directory: ${DIR}. The results file: ${DIR}/measure-results-impl-${tag}.md.${searchText(DIR)}
Final reply: the schema.`;
}

/** Decides a question of a unit or a stage; the same question gets the same decision again. */
export const decide = createDecider<ImplementQuestion, DecideAnswer, ImplementDecision>({
  scope: (q) => q.unit,
  label: (q, _n, round, suffix) => `decide ${q.unit} ${round}${suffix ? ` ${suffix}` : ""}`,
  ask: (model, q, o) =>
    call(model, decidePrompt(q, o.results, o.extra, o.earlier), {
      label: o.label,
      role: "decider",
      schema: o.last ? DECIDE_LAST : DECIDE_SCHEMA,
      reads: readList("decider", q.fb),
      scope: q.fb,
    }),
  // an answer that needs a Mac cannot find its basis here, so Fable is not asked
  fableWanted: (d) => !d.needsMac,
  needsApproval: (q) => q.kind === "deviation",
  advise: async (q, d) => {
    const a = await advise(
      `decision ${q.unit}`,
      REPO,
      "design gap",
      d.adviceRequest || q.question,
      `The question: ${q.question} ${q.context || ""} The design: ${q.design || ""}`,
      q.fb,
    );
    return `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
  },
  measure: async (q, d, n, round) => {
    const tag = `${q.unit.replace(/[^A-Za-z0-9]+/g, "-")}-q${n}-${round}`;
    const m = await heavy(() =>
      call("measure", measurePrompt(d.measureRequests, tag, q.fb), {
        reads: readList("measurer", q.fb),
        scope: q.fb,
        label: `measure ${tag}`,
        role: "measurer",
        schema: MEASURE_SCHEMA,
      }),
    );
    if (m) for (const x of m.needsMac) report.needsMac.push({ unit: q.unit, ...x });
    return m
      ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, failed ${JSON.stringify(m.failed)})`
      : "\nThe measurement failed.";
  },
  fallback: {
    ...NO_ANSWER,
    needsMac: false,
    designChange: "",
    planChange: "",
    units: [],
    options: [],
  },
  from: (q) => q.unit,
  ledgerLabel: (q) => `ledger ${q.unit}`,
  decisionOf: (e) => e.decision,
  toEntry: (q, d, lg) => {
    const verified = !!(lg && lg.basisVerified);
    // "impossible" holds only on a verified basis; otherwise it is an ordinary provisional decision
    // that keeps the feature (conservative).
    const isImpossible = d.outcome === "impossible" && verified && !d.provisional;
    const decision =
      d.outcome === "impossible" && !isImpossible
        ? `Keep the feature as the design says (decided provisionally: a claim that it is impossible did not verify: ${d.decision})`
        : d.decision;
    const kind = q.kind || (q.claim ? "claim" : "question");
    judged(kind, q.unit, q.question, decision, d, lg);
    const provisional = !!d.provisional || !verified;
    const out: ImplementDecision = {
      unit: q.unit,
      question: q.question,
      outcome: isImpossible ? "impossible" : "decided",
      decision,
      basis: d.basis,
      codeChange: d.codeChange || "",
      provisional,
      confidence: verified ? "high" : "low",
      importantKind: d.importantKind || "",
      designChange: d.designChange || "",
      planChange: d.planChange || "",
      questionKind: d.questionKind || "",
      approval: d.approval || "",
      options: d.options || [],
      proposedStandard: d.proposedStandard || "",
      reportAfterwards: reportReasons(provisional, d),
    };
    if (out.reportAfterwards.length)
      report.reportAfterwards.push({
        unit: q.unit,
        kind,
        question: q.question,
        decision,
        basis: d.basis,
        reportAfterwards: out.reportAfterwards,
        ...(out.importantKind ? { importantKind: out.importantKind } : {}),
        ...(out.designChange ? { designChange: out.designChange } : {}),
        ...(verified
          ? {}
          : { unverified: lg ? lg.unverified : ["the decision was not appended to the record"] }),
      });
    if (isImpossible)
      report.impossible.push({
        unit: q.unit,
        feature: q.question,
        decision,
        basis: d.basis,
        citations: d.citations || [],
        measurements: d.measurements || [],
        units: d.units || [],
        ledger: lg ? `${LEDGER} ${lg.entry}` : null,
      });
    if (d.needsMac) report.needsMac.push({ unit: q.unit, id: "decision", reason: d.decision });
    if (out.proposedStandard)
      report.proposedStandards.push({
        unit: q.unit,
        standard: out.proposedStandard,
        question: q.question,
        decision: d.decision,
      });
    return out;
  },
});
