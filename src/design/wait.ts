// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { DesignState } from "./state.ts";
import { hasInbox } from "./state.ts";

/** A point where a set of lanes waits for each other. */
export interface Barrier<T> {
  /** Waits until every member arrived or left, and returns the result of the work done then. */
  arrive: (letter: string) => Promise<T | null>;
  /** Takes a lane out of the members, when it ends before the point. */
  leave: (letter: string) => void;
}

/** The lanes that run, so not those that wait for news. */
let active = 0;

/** The lanes that wait for news, by letter. */
const parked = new Map<string, (go: boolean) => void>();

/** Ends every waiting lane once no lane runs, since no news can come any more. */
function releaseWhenQuiet() {
  if (active > 0) return;
  for (const [letter, go] of parked) {
    parked.delete(letter);
    go(false);
  }
}

/** Counts a lane that starts. */
export function startLane() {
  active++;
}

/** Counts a lane that ends without waiting. */
export function endLane() {
  active--;
  releaseWhenQuiet();
}

/**
 * Lets a lane wait until another design's agent gives it a finding or a decision.
 *
 * @param st - the design of the lane
 * @returns true when news came, false when no lane runs any more and the lane ends
 */
export function park(st: DesignState): Promise<boolean> {
  if (hasInbox(st)) return Promise.resolve(true);
  return new Promise((go) => {
    parked.set(st.letter, go);
    active--;
    releaseWhenQuiet();
  });
}

/**
 * Wakes the lane of a design that waits, after its inbox got something.
 *
 * @param st - the design
 */
export function news(st: DesignState) {
  const go = parked.get(st.letter);
  if (!go) return;
  parked.delete(st.letter);
  active++;
  go(true);
}

/**
 * Builds a point where the lanes of a set of designs wait for each other. The work runs once, when
 * the last member arrives or leaves; when it throws, every member gets null.
 *
 * @param members - the letters of the designs
 * @param work - the work done when every member is there
 * @returns the point
 */
export function barrier<T>(members: string[], work: () => Promise<T>): Barrier<T> {
  const waiting = new Set(members);
  let started = false;
  let done: (v: T | null) => void = () => {};
  const result = new Promise<T | null>((r) => (done = r));
  const check = () => {
    if (waiting.size || started) return;
    started = true;
    void work().then(done, (e: unknown) => {
      log(`the work at a meeting point of the lanes failed: ${String(e)}`);
      done(null);
    });
  };
  return {
    arrive: (letter) => {
      waiting.delete(letter);
      check();
      return result;
    },
    leave: (letter) => {
      waiting.delete(letter);
      check();
    },
  };
}
