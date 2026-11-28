// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Answer } from "./decision.ts";
import { ended, formProblem, hasBasis, qKey } from "./decision.ts";
import type { LedgerAnswer, LedgerPlace, LedgerResult, VerifyOutput } from "./ledger.ts";
import { appendByRunner, appendedText, ledgerResult } from "./ledger.ts";
import type { Model } from "./limit.ts";

/** A question as the decision loop reads it. */
export interface Question {
  /** The question. */
  question: string;
}

/** An answer of the decision agent as the loop reads it. */
export interface DecideAnswer extends LedgerAnswer, Omit<Answer, keyof LedgerAnswer> {
  /** Decided, impossible, measure first or ask the adviser. */
  outcome: string;
  /** What the decision agent asks the adviser. */
  adviceRequest?: string;
  /** The output of verify-basis.mjs when the agent appended its decision. */
  ledger?: VerifyOutput;
}

/** One call of the decision agent within a round. */
export interface AskOptions {
  /** The display label of the call. */
  label: string;
  /** The last round, which can only decide. */
  last: boolean;
  /** The measurement results and the advice so far. */
  results: string;
  /** The text after the results: the end of the rounds, the request of Fable or the form. */
  extra: string;
  /** The decisions taken for the same scope before this question. */
  earlier: { question: string; decision: string }[];
}

/** How a round asks, measures, advises and records its decisions. */
export interface DeciderForm<Q extends Question, A extends DecideAnswer, E> {
  /** The design letter or the unit whose decisions the question joins. */
  scope: (q: Q) => string;
  /** The label of a call: its round from 0 and a suffix ("", "fable", "form"). */
  label: (q: Q, n: number, round: number, suffix: string) => string;
  /** Calls the decision agent on the question. */
  ask: (model: Model, q: Q, opts: AskOptions) => Promise<A | null>;
  /** Whether a provisional answer, or one without a basis, goes to Fable. */
  fableWanted: (d: A) => boolean;
  /** Whether the question asks for an approval, whatever kind the answer gives it. */
  needsApproval: (q: Q) => boolean;
  /** Serves the adviser request of an answer and returns the text for the next round. */
  advise: (q: Q, d: A) => Promise<string>;
  /** Serves the measure requests of an answer and returns the text for the next round. */
  measure: (q: Q, d: A, n: number, round: number) => Promise<string>;
  /** The answer when the decision agent gave none. */
  fallback: A;
  /** The decision record. */
  ledger: LedgerPlace;
  /** Who asked, as the entry of the record names it. */
  from: (q: Q) => string;
  /** The label of the runner that appends when the agent did not. */
  ledgerLabel: (q: Q, n: number) => string;
  /** Builds the decision of the round from the final answer and its entry. */
  toEntry: (q: Q, d: A, lg: LedgerResult | null, n: number) => E;
  /** The decision text of an entry, for the decisions taken before. */
  decisionOf: (e: E) => string;
}

/** The text after the results in the last round. */
const END = 'No more measurement or advice: answer outcome "decided" or "impossible".';

/**
 * Builds the decision loop of a round. Opus decides in at most three rounds; an answer with no
 * basis, or a provisional one, goes to Fable, and an answer of the wrong form is asked once more.
 * "advice" and "measure" are served and the question is asked again. The decision agent appends its
 * own decision to the record; a runner appends it when the agent did not. Decisions run at once,
 * and a question asked again, or while it is being decided, gets the same decision.
 *
 * @param form - how the round asks, measures, advises and records
 * @returns the function that decides one question
 */
export function createDecider<Q extends Question, A extends DecideAnswer, E>(
  form: DeciderForm<Q, A, E>,
) {
  const byQuestion = new Map<string, Promise<E>>();
  const taken: { scope: string; question: string; decision: string }[] = [];
  const seq: Record<string, number> = {};

  async function decideOne(q: Q): Promise<E> {
    const scope = form.scope(q);
    const n = (seq[scope] = (seq[scope] || 0) + 1);
    const earlier = taken
      .filter((x) => x.scope === scope)
      .map((x) => ({ question: x.question, decision: x.decision }))
      .sort((a, b) => a.question.localeCompare(b.question));
    let results = "";
    let d: A | null = null;
    // the entries the agents of this question appended
    const appended: string[] = [];
    const note = (x: A | null) => {
      const e = x && ledgerResult(x.ledger);
      if (e && !appended.includes(e.entry)) appended.push(e.entry);
    };
    for (let round = 0; round <= 2; round++) {
      const last = round === 2;
      const end =
        (last ? END : "") +
        (form.needsApproval(q) ? "\nThis question is an approval: answer approval yes or no." : "");
      const ask = (model: Model, extra: string, suffix: string) =>
        form.ask(model, q, {
          label: form.label(q, n, round, suffix),
          last,
          results,
          extra,
          earlier,
        });
      d = await ask("opus", end, "");
      note(d);
      if (d && ended(d.outcome) && (!hasBasis(d) || d.provisional) && form.fableWanted(d)) {
        const f = await ask(
          "fable",
          `${end}\nAn Opus agent answered "${d.decision}" ${d.provisional ? "provisionally" : "without a quoted passage or a measurement"} (${d.basis}). Find the basis (read the standard or the source, or measure) and decide again.${appendedText(d)}`,
          "fable",
        );
        note(f);
        if (f) d = f;
      }
      const problem = formProblem(d, form.needsApproval(q));
      if (problem) {
        const again = await ask(
          "opus",
          `${end}\nYour answer did not take the required form: ${problem}. Answer again in that form.${appendedText(d)}`,
          "form",
        );
        note(again);
        if (again) d = again;
      }
      if (!d || ended(d.outcome)) break;
      if (last) {
        d = { ...d, outcome: "decided", provisional: true };
        break;
      }
      results +=
        d.outcome === "advice" ? await form.advise(q, d) : await form.measure(q, d, n, round);
    }
    const answer = d || form.fallback;
    // an answer that replaces one the agent appended supersedes that entry
    const earlierEntry = appended.at(-1);
    const lg =
      ledgerResult(answer.ledger) ||
      (await appendByRunner(
        form.ledgerLabel(q, n),
        "Decide",
        form.ledger,
        form.from(q),
        q.question,
        {
          ...answer,
          ...(earlierEntry ? { supersedes: earlierEntry } : {}),
        },
      ));
    const entry = form.toEntry(q, answer, lg, n);
    taken.push({ scope, question: q.question, decision: form.decisionOf(entry) });
    return entry;
  }

  return (q: Q): Promise<E> => {
    const k = qKey(q.question);
    let p = byQuestion.get(k);
    if (!p) byQuestion.set(k, (p = decideOne(q)));
    return p;
  };
}

/** The answer of a decision agent that gave none: DEFAULT of its rules, provisional. */
export const NO_ANSWER = {
  outcome: "decided" as const,
  decision: "no answer: decide by DEFAULT of the rules of the decision agent",
  basis: "the decision agent failed",
  citations: [],
  measurements: [],
  provisional: true,
  importantKind: "",
  proposedStandard: "",
  questionKind: "" as const,
  approval: "" as const,
  options: [],
};
