// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ended, formProblem, hasBasis, qKey, reportReasons } from "../core/decision.ts";
import { oneDecision } from "../core/limit.ts";
import type { Model } from "../core/limit.ts";
import type { FromSchema } from "../core/schema.ts";
import { advise } from "./advice.ts";
import { call } from "./call.ts";
import { BENCH_CPUS, DIR, LEDGER, PINNED, REPO, REST_CPUS } from "./config.ts";
import { heavy } from "./heavy.ts";
import { args } from "./input.ts";
import { appendLedger, qSeq } from "./ledger.ts";
import { readList, readingText } from "./reading.ts";
import { DECIDE_LAST, DECIDE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import { byKeys, report, judged } from "./state.ts";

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
  /** Whether the question asked for an approval, a method or a fact. */
  questionKind: string;
  /** The answer to an approval question. */
  approval: string;
  /** The options a method question considered. */
  options: DecideReply["options"];
  /** The line of a standard the decision proposes. */
  proposedStandard: string;
  /** Why the owner reads the decision afterwards. */
  reportAfterwards: string[];
}

export const decidePrompt = (
  q: ImplementQuestion,
  results: string,
  extra: string,
  earlier: { question: string; decision: string }[],
) => `Work in ${REPO}. You are the decision agent of the implementation round of ${args.version}.
${readingText(readList("decider", q.fb), q.fb)}
Question from ${q.unit}${q.kind ? " (" + q.kind + ")" : ""}: ${q.question}
Context: ${q.context || ""}
The design to read: ${q.design || DIR + "/00-PLAN.md"}
${q.options && q.options.length ? "Options: " + q.options.join(" | ") : ""}
${earlier && earlier.length ? "Decisions already taken in this run for " + q.unit + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${results ? "Measurement results and advice so far:\n" + results : ""}
${extra || ""}
${q.claim ? 'This question is a claim of a reviewer: the change of the code goes in "codeChange", empty when the code already follows the behaviour.' : ""}
Name the kind of the question in "questionKind".
Final reply: the schema.`;

export const measurePrompt = (
  requests: unknown,
  tag: string,
  fb: string,
) => `Work in ${REPO}. You are the measurer of the implementation round of ${args.version}: the requests that a unit needs answered.
${readingText(readList("measurer", fb), fb)}
The requests: ${JSON.stringify(requests)}.${PINNED ? ` Run them under taskset -c ${REST_CPUS} (the cores ${BENCH_CPUS} are kept for the bench).` : ""}
The artifact directory: ${DIR}. The results file: ${DIR}/measure-results-impl-${tag}.md.
Final reply: the schema.`;

/** A question that was decided in this run gets the same answer again, without a new agent. */
export const decidedQ = new Map<string, ImplementDecision>();

export const decide = (q: ImplementQuestion) =>
  oneDecision(async () => {
    const seen = decidedQ.get(qKey(q.question));
    if (seen) return seen;
    const earlier = [...decidedQ.values()]
      .filter((x) => x.unit === q.unit)
      .map((x) => ({ question: x.question, decision: x.decision }))
      .sort(byKeys("question"));
    const qn = (qSeq[q.unit] = (qSeq[q.unit] || 0) + 1);
    let results = "";
    let d: DecideAnswer | null = null;
    for (let round = 0; round <= 2; round++) {
      const last = round === 2;
      const end = last
        ? 'No more measurement or advice: answer outcome "decided" or "impossible".'
        : "";
      const ask = (model: Model, extra: string, label: string) =>
        call(model, decidePrompt(q, results, extra, earlier), {
          label,
          role: "decider",
          schema: last ? DECIDE_LAST : DECIDE_SCHEMA,
          retry: false,
          reads: readList("decider", q.fb),
        });
      d = await ask("opus", end, `decide ${q.unit} ${round}`);
      // an answer that cites nothing and measured nothing, or a provisional one on what can be read or measured here,
      // is decided again by Fable
      if (d && ended(d.outcome) && (!hasBasis(d) || d.provisional) && !d.needsMac) {
        const f = await ask(
          "fable",
          `${end}\nAn Opus agent answered "${d.decision}" ${d.provisional ? "provisionally" : "without a quoted passage or a measurement"} (${d.basis}). Find the basis (read the standard or the source, or measure) and decide again.`,
          `decide ${q.unit} ${round} fable`,
        );
        if (f) d = f;
      }
      const problem = formProblem(d, q.kind === "deviation");
      if (problem) {
        const again = await ask(
          "opus",
          `${end}\nYour answer did not take the required form: ${problem}. Answer again in that form.`,
          `decide ${q.unit} ${round} form`,
        );
        if (again) d = again;
      }
      if (!d || ended(d.outcome)) break;
      if (d.outcome === "advice") {
        const a = await advise(
          `decision ${q.unit}`,
          REPO,
          "design gap",
          d.adviceRequest || q.question,
          `The question: ${q.question} ${q.context || ""} The design: ${q.design || ""}`,
          q.fb,
        );
        results += `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
        continue;
      }
      const tag = `${q.unit.replace(/[^A-Za-z0-9]+/g, "-")}-q${qn}-${round}`;
      const m = await heavy(() =>
        call("measure", measurePrompt(d?.measureRequests, tag, q.fb), {
          reads: readList("measurer", q.fb),
          label: `measure ${tag}`,
          role: "measurer",
          schema: MEASURE_SCHEMA,
          retry: false,
        }),
      );
      results += m
        ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, failed ${JSON.stringify(m.failed)})`
        : "\nThe measurement failed.";
      if (m) for (const n of m.needsMac) report.needsMac.push({ unit: q.unit, ...n });
    }
    if (!d)
      d = {
        outcome: "decided",
        decision: "no answer: decide by DEFAULT of the rules of the decision agent",
        basis: "the decision agent failed",
        citations: [],
        measurements: [],
        provisional: true,
        needsMac: false,
        importantKind: "",
        designChange: "",
        questionKind: "",
        approval: "",
        options: [],
        units: [],
        proposedStandard: "",
      };
    const lg = await appendLedger(q, d, reportReasons(false, d));
    const verified = !!(lg && lg.basisVerified);
    // "impossible" holds only on a verified basis; otherwise it is an ordinary provisional decision that keeps the feature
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
          : { unverified: lg ? lg.unverified : ["the ledger call gave no answer"] }),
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
    decidedQ.set(qKey(q.question), out);
    return out;
  });
