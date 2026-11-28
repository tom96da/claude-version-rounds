// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** The reply of the adviser. */
export interface Advice {
  /** The advice. */
  advice: string;
  /** What the advice rests on. */
  basis: string;
}

/** The schema of the adviser's reply, without its reading list. */
export const ADVICE_SCHEMA = {
  type: "object",
  properties: { advice: { type: "string" }, basis: { type: "string" } },
  required: ["advice", "basis"],
} as const;

/** One question to the adviser, with how the round asks it and records it. */
export interface AdviceRequest {
  /** Who asks. */
  asker: string;
  /** The question. */
  question: string;
  /** Calls the adviser with the model chosen. */
  ask: (model: "opus" | "fable") => Promise<Advice | null>;
  /** Records the call once the adviser replied; a missing reply is recorded as such. */
  record: (model: "opus" | "fable", answer: Advice) => Promise<unknown>;
}

/** The asker and question of every question asked so far. */
const advised = new Set<string>();

/**
 * Asks the adviser, which advises and decides nothing. Opus answers first; the same question from
 * the same asker goes to Fable.
 *
 * @param request - the question and how the round asks and records it
 * @returns the reply of the adviser, or null when it gave none
 */
export async function advise(request: AdviceRequest) {
  const key = `${request.asker}|${String(request.question).trim().replace(/\s+/g, " ").toLowerCase()}`;
  const model = advised.has(key) ? "fable" : "opus";
  advised.add(key);
  const a = await request.ask(model);
  await request.record(model, {
    advice: a ? a.advice : "the adviser gave no answer",
    basis: a ? a.basis : "",
  });
  return a;
}
