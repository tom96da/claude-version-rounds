// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The "@" keeps this workflow out of the slash command candidates.
export const meta = {
  name: "implement-round@tom96da",
  description:
    "Started by the skill /version-rounds:implement <version>, which builds the input object; do not run this directly. Implementation round of one version: units in parallel lanes with a Sonnet review loop per commit, a PR chain with whole-repo checks, an Opus review per PR, one Fable whole review, a decision agent for open questions, cleanup. Pushes nothing.",
  phases: [
    { title: "Setup" },
    { title: "Prepare" },
    { title: "Implement" },
    { title: "Review" },
    { title: "Fix" },
    { title: "Check" },
    { title: "Commit" },
    { title: "Record" },
    { title: "Integrate" },
    { title: "Measure" },
    { title: "Decide" },
    { title: "Advise" },
    { title: "Recover" },
    { title: "Whole review" },
    { title: "Cleanup" },
    { title: "Monitor" },
  ],
};
