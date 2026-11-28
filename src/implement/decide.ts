// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { BENCH_CPUS, DIR, LEDGER, PINNED, REPO, REST_CPUS } from "./config.ts";
import { advise } from "./core/advice.ts";
import { call } from "./core/call.ts";
import { appendLedger, qSeq } from "./core/decision/ledger.ts";
import { ENDED, afterwards, formProblem, hasBasis, qKey } from "./core/decision/rules.ts";
import { DECIDE_LAST, DECIDE_SCHEMA } from "./core/decision/schema.ts";
import { oneDecision } from "../core/limit.ts";
import { readList, readingText } from "./core/reads.ts";
import { heavy } from "./heavy.ts";
import { MEASURE_SCHEMA } from "./schemas.ts";
import { byKeys, report } from "./state.ts";

/** One line of the judgment list: the kind, the quoted basis and where it is recorded */
export const judged = (kind, unit, question, decision, d, lg) =>
  report.judgments.push({
    kind,
    unit,
    question,
    decision,
    basis: d.basis || "",
    quotes: (d.citations || []).map((c) => `${c.file}${c.line ? ":" + c.line : ""} "${c.quote}"`),
    measurements: (d.measurements || []).map((m) => `${m.id} (${m.file})`),
    recorded:
      lg && lg.ok ? `${LEDGER} ${lg.entry || ""}`.trim() : "not recorded: the ledger call failed",
  });
export const decidePrompt = (
  q,
  results,
  extra,
  earlier,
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
  requests,
  tag,
  fb,
) => `Work in ${REPO}. You are the measurer of the implementation round of ${args.version}: the requests that a unit needs answered.
${readingText(readList("measurer", fb), fb)}
The requests: ${JSON.stringify(requests)}.${PINNED ? ` Run them under taskset -c ${REST_CPUS} (the cores ${BENCH_CPUS} are kept for the bench).` : ""}
The artifact directory: ${DIR}. The results file: ${DIR}/measure-results-impl-${tag}.md.
Final reply: the schema.`;

/** A question that was decided in this run gets the same answer again, without a new agent. */
export const decidedQ = new Map();

export const decide = (q) =>
  oneDecision(async () => {
    const seen = decidedQ.get(qKey(q));
    if (seen) return seen;
    const earlier = [...decidedQ.values()]
      .filter((x) => x.unit === q.unit)
      .map((x) => ({ question: x.question, decision: x.decision }))
      .sort(byKeys("question"));
    const qn = (qSeq[q.unit] = (qSeq[q.unit] || 0) + 1);
    let results = "";
    let d = null;
    for (let round = 0; round <= 2; round++) {
      const last = round === 2;
      const end = last
        ? 'No more measurement or advice: answer outcome "decided" or "impossible".'
        : "";
      const ask = (model, extra, label) =>
        call(model, decidePrompt(q, results, extra, earlier), {
          label,
          phase: "Decide",
          schema: last ? DECIDE_LAST : DECIDE_SCHEMA,
          retry: false,
          reads: readList("decider", q.fb),
        });
      d = await ask("opus", end, `decide ${q.unit} ${round}`);
      // an answer that cites nothing and measured nothing, or a provisional one on what can be read or measured here,
      // is decided again by Fable
      if (d && ENDED.includes(d.outcome) && (!hasBasis(d) || d.provisional) && !d.needsMac) {
        const f = await ask(
          "fable",
          `${end}\nAn Opus agent answered "${d.decision}" ${d.provisional ? "provisionally" : "without a quoted passage or a measurement"} (${d.basis}). Find the basis (read the standard or the source, or measure) and decide again.`,
          `decide ${q.unit} ${round} fable`,
        );
        if (f) d = f;
      }
      const problem = formProblem(d, q);
      if (problem) {
        const again = await ask(
          "opus",
          `${end}\nYour answer did not take the required form: ${problem}. Answer again in that form.`,
          `decide ${q.unit} ${round} form`,
        );
        if (again) d = again;
      }
      if (!d || ENDED.includes(d.outcome)) break;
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
        call("measure", measurePrompt(d.measureRequests, tag, q.fb), {
          reads: readList("measurer", q.fb),
          label: `measure ${tag}`,
          phase: "Decide",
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
    const lg = await appendLedger(q, d, afterwards(false, d));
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
    const out = {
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
      reportAfterwards: afterwards(provisional, d),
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
    decidedQ.set(qKey(q), out);
    return out;
  });
