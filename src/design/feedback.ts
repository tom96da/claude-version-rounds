// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { copyFeedback, feedbackCopy } from "../core/feedback.ts";
import { DIR, REPO } from "./config.ts";

/** The feedback copies that were not made, with the reason. */
export const feedbackFailures: { key: string; reason: string }[] = [];

/**
 * The feedback copy that the agents of a design read; the reconciler and the whole review read the
 * one of the whole set.
 *
 * @param letter - the letter of the design, "whole" or none
 * @returns the path of the copy
 */
export function feedbackOf(letter: string | undefined) {
  return feedbackCopy(DIR, letter || "whole");
}

/**
 * Copies the owner's FEEDBACK.md for a design at the start of one of its rounds, or for the whole
 * set before the reconciler and the whole review.
 *
 * @param key - the letter of the design, or "whole"
 * @param phase - the phase of the caller
 */
export async function copyFor(key: string, phase: string) {
  const why = await copyFeedback(REPO, DIR, key, phase);
  if (why) feedbackFailures.push({ key, reason: why });
}
