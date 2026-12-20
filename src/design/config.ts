// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  field,
  inRoot,
  readLimits,
  setExecRoles,
  setFeedback,
  setLedger,
  setSteps,
  setLimits,
  setReadCheck,
  readUsageThreshold,
  setUsageWatch,
} from "#core";

import { args } from "./input.ts";

if (!args || !args.version || !Array.isArray(args.designs) || !args.units) {
  throw new Error(
    "args needs {version, decisions, designs, units}: the skill design reads designs.json and passes it",
  );
}

// Where things are comes from the input: root (the project, absolute), outDir (the artifacts of
// the round), flowDir (this workflow) and toolsDir (the tools both rounds share), each relative to
// root or absolute; the plan is <outDir>/PLAN.md.
for (const k of ["root", "outDir", "flowDir", "toolsDir"] as const)
  if (typeof args[k] !== "string" || !args[k])
    throw new Error(`args.${k} is required (designs.json carries it)`);
export const REPO = args.root;
export const DIR = inRoot(REPO, args.outDir);
export const FLOW = inRoot(REPO, args.flowDir);
/** The plan of the round: what each feature must do, and how it is to be realized. */
export const PLAN = `${DIR}/PLAN.md`;
for (const d of args.designs)
  if (typeof d.chapter !== "string" || !d.chapter)
    throw new Error(`design ${d.letter} needs a "chapter": its chapter in the plan`);
/** The sentence that names the chapter of a design or the units in the plan, empty when it has none. */
export function chapterText(letter: string | undefined) {
  const c = [...args.designs, args.units].find((d) => d.letter === letter)?.chapter;
  return c ? ` The chapter of this design is "${c}".` : "";
}
/** The sentence of a prompt that names the plan and the decisions that hold. */
export const PLAN_LINE = `The plan of the round is in ${PLAN}: read it whole. ${args.decisions || "The decisions of " + PLAN} are FINAL.`;
/** The directory of the tools both rounds share. */
export const TOOLS = inRoot(REPO, args.toolsDir);
export const LEDGER = `${DIR}/DECISIONS.md`;
/**
 * The table that the script of the implementation round reads, with the units of the units file.
 */
export const UNITS_JSON = `${DIR}/units.json`;
if (typeof args.nonce !== "string" || !args.nonce)
  throw new Error(
    "args.nonce is required: the skill puts a random nonce of the run into the input",
  );
setReadCheck(REPO, `${TOOLS}/check-reads.mjs`, args.nonce);
setLedger({ tool: `${TOOLS}/verify-basis.mjs`, root: REPO, file: LEDGER });
setSteps(`${TOOLS}/step.mjs`);
setFeedback(REPO, DIR);

if (
  !args.project ||
  !Array.isArray(args.project.askKinds?.design) ||
  !args.project.askKinds.design.length
)
  throw new Error(
    "args.project.askKinds.design needs the kinds of fact a designer may ask the adviser for: designs.json names the project file in projectFile",
  );
/**
 * The limits of the agents, of those that run code, of Opus, Fable, the measurements and the
 * asking, from the input or the project file.
 */
export const LIMITS = readLimits(args, args.project);
setLimits(LIMITS);
setUsageWatch(
  `${TOOLS}/usage-watch.mjs`,
  readUsageThreshold(args, args.project),
  readUsageThreshold(args, args.project, "usageWeekThreshold"),
);
/**
 * The agents at once, and those that run code, that the implementation round is expected to have.
 * The units writer takes them as a hint; the input, then the project file, then this round's own
 * limits set them.
 */
export const PLAN_LIMITS = (["planMaxAgents", "planMaxExec"] as const).map((k, i) => {
  const v = field(args, k) ?? field(args.project, k) ?? [LIMITS.maxAgents, LIMITS.maxExec][i];
  if (!Number.isInteger(v) || (v as number) < 1)
    throw new Error(`${k} is a whole number of at least 1 (the input or the project file sets it)`);
  return v as number;
}) as [agents: number, exec: number];
setExecRoles(["measurer"]);
/** The kinds of fact a designer may ask the adviser for. */
export const ASK_KINDS = args.project.askKinds.design;

// The reading of each role is this workflow's roles/<role>.md and the project rules in args.rules,
// which holds the files every agent reads in common and the rules of each role in roles.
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
if (!Array.isArray(args.rules.roles.writer) || !args.rules.roles.writer.length) {
  throw new Error(
    "args.rules.roles.writer needs the project rules of the writer (see roles/writer.md); designs.json carries it",
  );
}
for (const role of ["reviewer", "wholeReviewer"])
  if (!Array.isArray(args.rules.roles[role]) || !args.rules.roles[role].length)
    throw new Error(
      `args.rules.roles.${role} needs the project rules of the ${role} (see roles/); designs.json carries it`,
    );
// The measurer is used only when measurement is on.
if (
  args.skipMeasure !== true &&
  (!Array.isArray(args.rules.roles.measurer) || !args.rules.roles.measurer.length)
)
  throw new Error(
    "args.rules.roles.measurer needs the project rules of the measurer (see roles/measurer.md); designs.json carries it",
  );
if (!Array.isArray(args.rules.roles.adviser) || !args.rules.roles.adviser.length)
  throw new Error(
    "args.rules.roles.adviser needs the project rules of the adviser (see roles/adviser.md); designs.json carries it",
  );
if (!Array.isArray(args.rules.roles.unitsWriter) || !args.rules.roles.unitsWriter.length)
  throw new Error(
    "args.rules.roles.unitsWriter needs the project rules of the units writer (see roles/units-writer.md); designs.json carries it",
  );
/**
 * The project rules of a role, each resolved against the root, empty when the role has none.
 *
 * @param files - the project rules of the role, or none
 * @returns the rules, each an absolute path
 */
function rulesOf(files: string[] | undefined) {
  return (Array.isArray(files) ? files : []).map((p) => inRoot(REPO, p));
}
/** The project rules every agent reads, and after them the project rules of each role. */
export const COMMON_RULES = rulesOf(args.rules.common);
export const DECIDER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.decider)];
export const WRITER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.writer)];
/** The fixer has no slot, so its project rules are optional. */
export const FIXER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.fixer)];
export const MEASURER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.measurer)];
export const ADVISER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.adviser)];
export const UNITS_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.unitsWriter)];
export const RECONCILER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.reconciler)];
export const REVIEWER_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.reviewer)];
export const WHOLE_RULES = [...COMMON_RULES, ...rulesOf(args.rules.roles.wholeReviewer)];

/** The letter of the units. */
export const U = args.units.letter;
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
/** The designs exist, so no writer runs and every design starts at its round 1. */
export const SKIP_WRITE = args.skipWrite === true;
/** No measure pass, no measurement for a decision and no handout. */
export const SKIP_MEASURE = args.skipMeasure === true;
/**
 * The environments a measurer runs in (designs.json `environments`). When it is unset, the project
 * rules of the measurer name them.
 */
export const ENVIRONMENTS = Array.isArray(args.environments) ? args.environments : [];
/** The sentence that names the environments, empty when there are none. */
export const environmentsText = ENVIRONMENTS.length
  ? ` The environments: ${ENVIRONMENTS.join(", ")}.`
  : "";
/**
 * The upper bound of the measurement loop (passes of one design, rounds of one settle). When it is
 * unset, the loop ends when a pass answers nothing new.
 */
export const MEASURE_LOOP_MAX =
  [args.measureLoopMax, args.project.measureLoopMax].find(
    (v): v is number => Number.isInteger(v) && (v as number) > 0,
  ) ?? null;
/**
 * The reconciler compares the designs for shared items before their first review (designs.json
 * `reconcilerModel`).
 */
export const RECONCILER_MODEL =
  [args.reconcilerModel, args.project.reconcilerModel].find(
    (v): v is "opus" | "sonnet" => v === "opus" || v === "sonnet",
  ) ?? "sonnet";
