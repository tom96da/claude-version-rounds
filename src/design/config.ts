// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { setReadCheck, readLimits, setLedger, setLimits } from "#core";

import { args } from "./input.ts";
if (!args || !args.version || !Array.isArray(args.designs) || !args.units) {
  throw new Error(
    "args needs {version, decisions, designs, units}: the skill design-round reads designs.json and passes it",
  );
}
// Where things are comes from the input: root (the project, absolute), outDir (the artifacts of the round, relative to root)
// flowDir (this workflow, relative to root) and toolsDir (the tools both rounds share, relative to root). Every design and the
// units carry a goal file that the owner wrote before the run.
for (const k of ["root", "outDir", "flowDir", "toolsDir"] as const)
  if (typeof args[k] !== "string" || !args[k])
    throw new Error(`args.${k} is required (designs.json carries it)`);
if (
  !args.project ||
  !Array.isArray(args.project.askKinds?.design) ||
  !args.project.askKinds.design.length
)
  throw new Error(
    "args.project.askKinds.design needs the kinds of fact a designer may ask the adviser for: designs.json names the project file in projectFile",
  );
/** The kinds of fact a designer may ask the adviser for. */
export const ASK_KINDS = args.project.askKinds.design;
/** The limits of Opus, Fable, the measurements and the asking, from the input or the project file. */
export const LIMITS = readLimits(args, args.project);
setLimits(LIMITS);
if (typeof args.goal !== "string" || !args.goal)
  throw new Error(
    "args.goal is required: the one file of the round that states the common goal, with a chapter for each design",
  );
for (const d of args.designs)
  if (typeof d.chapter !== "string" || !d.chapter)
    throw new Error(`design ${d.letter} needs a "chapter": its chapter in the goal file`);
export const REPO = args.root;
setReadCheck(REPO, `${REPO}/${args.toolsDir}/check-reads.mjs`);
export const DIR = args.outDir;
/**
 * The rules of the decision agent: this workflow's roles/decider.md (generic) and the project rules
 * named in args.rules. args.rules = { common: [files every agent reads], roles: { decider: [the
 * project rules of the decision agent] } }.
 */
export const FLOW = args.flowDir;
if (
  !args.rules ||
  !args.rules.roles ||
  !Array.isArray(args.rules.roles.decider) ||
  !args.rules.roles.decider.length
) {
  throw new Error(
    "args.rules.roles.decider needs the project rules of the decision agent (see roles/decider.md); designs.json carries it",
  );
}
export const COMMON_RULES = Array.isArray(args.rules.common) ? args.rules.common : [];
export const DECIDER_RULES = [...COMMON_RULES, ...args.rules.roles.decider];
if (!Array.isArray(args.rules.roles.writer) || !args.rules.roles.writer.length) {
  throw new Error(
    "args.rules.roles.writer needs the project rules of the writer (see roles/writer.md); designs.json carries it",
  );
}
export const WRITER_RULES = [...COMMON_RULES, ...args.rules.roles.writer];
for (const role of ["reviewer", "wholeReviewer"])
  if (!Array.isArray(args.rules.roles[role]) || !args.rules.roles[role].length)
    throw new Error(
      `args.rules.roles.${role} needs the project rules of the ${role} (see roles/); designs.json carries it`,
    );
/** The fixer has no slot: its project rules are optional */
export const FIXER_RULES = [
  ...COMMON_RULES,
  ...(Array.isArray(args.rules.roles.fixer) ? args.rules.roles.fixer : []),
];
// The measurer is used only when measurement is on.
if (
  args.skipMeasure !== true &&
  (!Array.isArray(args.rules.roles.measurer) || !args.rules.roles.measurer.length)
)
  throw new Error(
    "args.rules.roles.measurer needs the project rules of the measurer (see roles/measurer.md); designs.json carries it",
  );
export const MEASURER_RULES = [
  ...COMMON_RULES,
  ...(Array.isArray(args.rules.roles.measurer) ? args.rules.roles.measurer : []),
];
if (!Array.isArray(args.rules.roles.adviser) || !args.rules.roles.adviser.length)
  throw new Error(
    "args.rules.roles.adviser needs the project rules of the adviser (see roles/adviser.md); designs.json carries it",
  );
export const ADVISER_RULES = [...COMMON_RULES, ...args.rules.roles.adviser];
if (!Array.isArray(args.rules.roles.unitsWriter) || !args.rules.roles.unitsWriter.length)
  throw new Error(
    "args.rules.roles.unitsWriter needs the project rules of the units writer (see roles/units-writer.md); designs.json carries it",
  );
export const UNITS_RULES = [...COMMON_RULES, ...args.rules.roles.unitsWriter];
export const RECONCILER_RULES = [
  ...COMMON_RULES,
  ...(Array.isArray(args.rules.roles.reconciler) ? args.rules.roles.reconciler : []),
];
export const REVIEWER_RULES = [...COMMON_RULES, ...(args.rules.roles.reviewer ?? [])];
export const WHOLE_RULES = [...COMMON_RULES, ...(args.rules.roles.wholeReviewer ?? [])];
/**
 * The environments a measurer runs in (designs.json `environments`). Unset: the project rules of
 * the measurer say.
 */
export const ENVIRONMENTS = Array.isArray(args.environments) ? args.environments : [];
export const environmentsText = ENVIRONMENTS.length
  ? ` The environments: ${ENVIRONMENTS.join(", ")}.`
  : "";
/**
 * Rounds are counted per design from the moment it is written; a round with nothing to review still
 * counts. The cap is 8 rounds per design and there is no other limit.
 */
export const MAX_ROUNDS = 8;
/**
 * The schedule of a design's own rounds is Sonnet, Sonnet, Opus, Sonnet, Fable, then Sonnet. Rounds
 * 1, 3 (Opus) and 5 (Fable) always run, also for a design that converged early and for U.
 */
export const OPUS_ROUND = 3;
export const WHOLE_ROUND = 5;
export const U = args.units.letter;
/**
 * SkipWrite (the designs exist: no writer, every design starts at its round 1) and skipMeasure (no
 * measure pass, no measurement for a decision, no handout). Both default to false.
 */
export const SKIP_WRITE = args.skipWrite === true;
export const SKIP_MEASURE = args.skipMeasure === true;
/**
 * The reconciler compares the designs for shared items before their first review (designs.json
 * `reconcilerModel`).
 */
export const RECONCILER_MODEL =
  args.reconcilerModel === "opus" || args.reconcilerModel === "sonnet"
    ? args.reconcilerModel
    : "sonnet";
/**
 * The upper bound of the measurement loop (passes of one design, rounds of one settle). Unset: no
 * bound; the loop ends when a pass answers nothing new.
 */
export const MEASURE_LOOP_MAX =
  Number.isInteger(args.measureLoopMax) && (args.measureLoopMax ?? 0) > 0
    ? (args.measureLoopMax ?? null)
    : null;
/** One goal file for the round; each design has a chapter in it (the units may have one). */
export const GOAL = args.goal;
export const chapterText = (letter: string | undefined) => {
  const c = [...args.designs, args.units].find((d) => d.letter === letter)?.chapter;
  return c ? ` The chapter of this design is "${c}".` : "";
};
export const LEDGER = `${DIR}/DECISIONS.md`;
/** The directory of the tools both rounds share. */
export const TOOLS = `${REPO}/${args.toolsDir}`;

setLedger({ tool: `${TOOLS}/verify-basis.mjs`, root: REPO, file: LEDGER });
