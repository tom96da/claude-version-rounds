// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** A finding scored at or above this asks for another review when it is fixed. */
export const SCORE_MIN = 6;

/** An Opus review with this many heavy findings is followed by a second Opus review. */
export const SECOND_OPUS_AT = 3;

/** The schema of the states that a reviewer gives the findings of the reviews before. */
export const PREVIOUS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      id: { type: "string" },
      state: { enum: ["fixed", "not-fixed", "rejection-ok", "rejection-disputed"] },
    },
    required: ["id", "state"],
  },
} as const;

/** A review finding as the heavy rule reads it. */
export interface ScoredFinding {
  /** A finding, a suggestion or another kind. */
  kind?: string;
  /** The score of the finding. */
  score?: number;
}

/**
 * Whether a finding is heavy: any kind but a suggestion, scored at least SCORE_MIN.
 *
 * @param f - the finding
 * @returns true for a heavy finding
 */
export function isHeavy(f: ScoredFinding) {
  return f.kind !== "suggestion" && (f.score ?? -Infinity) >= SCORE_MIN;
}
