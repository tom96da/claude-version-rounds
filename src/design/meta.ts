// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The "@" keeps this workflow out of the slash command candidates.
export const meta = {
  name: "design-round@tom96da",
  description:
    "Started by the skill /version-rounds:design <version>, which builds the input object; do not run this directly. Design round of one version: write designs, measure their claims, review each design on its own schedule (Sonnet, Sonnet, Opus, Sonnet, Fable whole review, then Sonnet) that repeats only for accepted and fixed production findings, cap of 8 rounds per design; a decision agent decides every question and only an impossible feature reaches the user",
  phases: [
    { title: "Write" },
    { title: "Measure" },
    { title: "Reconcile" },
    { title: "Review" },
    { title: "Fix" },
    { title: "Units" },
    { title: "Whole review" },
    { title: "Advise" },
    { title: "Decide" },
    { title: "Monitor" },
  ],
};
