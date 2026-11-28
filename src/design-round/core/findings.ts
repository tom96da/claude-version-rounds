// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { SCORE_MIN } from "../config.ts";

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
};
export const previousText = (previous) =>
  previous.length
    ? `Findings of the reviews before, with the resolution of the fixer and its evidence (resolutionEvidence): ${JSON.stringify(previous)}
Return the state of every one of them in "previous" (see "Findings before" in the rules of your role).`
    : "";
export const heavy = (f) => f.kind !== "suggestion" && f.score >= SCORE_MIN;
