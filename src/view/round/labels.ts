/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the label of an agent call says: its verb, whom it works for and where that puts them. */

import type { Side, Stage } from "./types";

/** The verbs of the calls that work on a unit in a stage. */
export const UNIT_STAGE: Record<string, Stage> = {
  impl: "implement",
  commit: "commit",
  batch: "commit",
  review: "review",
  audit: "review",
  fix: "fix",
  fixup: "fix",
  settle: "fix",
  checks: "checks",
  diagnose: "checks",
  tip: "record",
  record: "record",
  clean: "record",
};
/** The calls that make a lane ready for its implementer. */
export const PREPARE = new Set(["history", "head", "worktree"]);
/** The stages whose end leaves one next stage only. */
export const NEXT: Partial<Record<Stage, Stage>> = { implement: "commit", commit: "review" };
/** The verbs of the calls that stand beside the stages. */
export const SIDE: Record<string, Side["kind"]> = {
  decide: "decide",
  consult: "decide",
  advise: "decide",
  measure: "decide",
  recover: "recover",
};
/** The steps of a PR stage, in their order. */
export const PR_STEPS = ["integrate", "review", "fix", "checks", "point"];
/** The step of a PR stage that a verb belongs to. */
export const PR_STEP: Record<string, number> = {
  integrate: 0,
  review: 1,
  fix: 2,
  fixup: 2,
  settle: 2,
  checks: 3,
  diagnose: 3,
  point: 4,
};

export const verbOf = (label: string) => label.split(" ")[0]!;

/** The words of a label after its verb, without the number of a checks run. */
export const namesOf = (label: string) =>
  label
    .split(" ")
    .slice(1)
    .map((w) => w.replace(/-c\d+.*$/, ""));
