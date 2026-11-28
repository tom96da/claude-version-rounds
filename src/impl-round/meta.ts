// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

export const meta = {
  name: "impl-round",
  description:
    "Implementation round of one version: units in parallel lanes with a Sonnet review loop per commit, a PR chain with whole-repo checks, an Opus review per PR, one Fable whole review, a decision agent for open questions, cleanup. Pushes nothing.",
  // one phase per role, so that /workflows shows how many agents of each role run
  phases: ["Setup", "Implement", "Review", "Fix", "Check", "Commit", "Integrate", "Measure", "Decide", "Advise", "Recover", "Whole review", "Cleanup"].map((title) => ({ title })),
};
