// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** How an agent is called, served and called again with the answers. */
export interface AskLoop<R> {
  /** Calls the agent, in round 0 without answers and after that with every answer so far. */
  ask: (answers: unknown[], round: number) => Promise<R | null>;
  /** Whether a reply asks for something the loop serves. */
  asks: (out: R) => boolean;
  /** Serves what a reply asks and returns the answers; none ends the loop with that reply. */
  serve: (out: R) => Promise<unknown[]>;
  /** The rounds of serving, Infinity for no limit. */
  max: number;
  /** Ends the loop at once with the reason it returns, checked after each reply and each serve. */
  halt?: () => string;
}

/** What an ask loop ends with. */
export interface AskResult<R> {
  /** The reply that asks nothing more, or null when the agent gave none or the limit came first. */
  out: R | null;
  /** The last reply the agent gave. */
  last: R | null;
  /** Every answer that was given. */
  answers: unknown[];
  /** Whether the last reply still asked when the limit came. */
  limited: boolean;
  /** Why `halt` ended the loop, when it did. */
  halted?: string;
}

/**
 * Calls an agent until its reply asks nothing more. Each reply that asks is served, and the agent
 * is called again with every answer so far, at most `max` times; the reply after the last round is
 * not served.
 *
 * @param loop - how the agent is called and served
 * @returns the reply that asks nothing more, the last reply and the answers
 */
export async function askLoop<R>(loop: AskLoop<R>): Promise<AskResult<R>> {
  const answers: unknown[] = [];
  let last: R | null = null;
  for (let round = 0; ; round++) {
    const out = await loop.ask(answers, round);
    if (out === null) return { out: null, last, answers, limited: false };
    last = out;
    const stopped = loop.halt?.();
    if (stopped) return { out: null, last, answers, limited: false, halted: stopped };
    if (!loop.asks(out)) return { out, last, answers, limited: false };
    if (round >= loop.max) return { out: null, last, answers, limited: true };
    const more = await loop.serve(out);
    answers.push(...more);
    const after = loop.halt?.();
    if (after) return { out: null, last, answers, limited: false, halted: after };
    if (!more.length) return { out, last, answers, limited: false };
  }
}
