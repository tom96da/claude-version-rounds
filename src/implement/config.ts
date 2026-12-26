// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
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

if (!args || !args.version || !Array.isArray(args.prs) || !Array.isArray(args.units)) {
  throw new Error(
    "args needs {version, prs, units, rules} (sharedFiles and ledger are optional): the skill implement passes the output of merge-args.mjs --impl on units.json",
  );
}

// Where things are comes from the input: root (the project, absolute), outDir (the artifacts of
// the version), flowDir (this workflow), toolsDir (the tools of both rounds) and goal (the goal
// file of the version), each relative to root or absolute.
for (const k of ["root", "outDir", "flowDir", "toolsDir", "goal"] as const)
  if (typeof args[k] !== "string" || !args[k])
    throw new Error(`args.${k} is required (the input of the run carries it)`);
export const REPO = args.root;
export const DIR = inRoot(REPO, args.outDir);
export const FLOW = inRoot(REPO, args.flowDir);
export const GOAL = inRoot(REPO, args.goal);
/** The directory of the tools both rounds share. */
export const TOOLS = inRoot(REPO, args.toolsDir);
export const LEDGER = args.ledger ? inRoot(REPO, args.ledger) : `${DIR}/DECISIONS.md`;
if (typeof args.nonce !== "string" || !args.nonce)
  throw new Error(
    "args.nonce is required: the skill puts a random nonce of the run into the input",
  );
setReadCheck(REPO, `${TOOLS}/check-reads.mjs`, args.nonce);
setLedger({ tool: `${TOOLS}/verify-basis.mjs`, root: REPO, file: LEDGER });
setSteps(`${TOOLS}/step.mjs`);
setFeedback(REPO, DIR);

/**
 * The chapter of each design in the goal file. units.json carries the designs of designs.json
 * (file, relative to outDir, and chapter), copied by the skill, and every unit's design needs one.
 */
export const chapterOf = new Map((args.designs || []).map((d) => [inRoot(DIR, d.file), d.chapter]));
for (const u of args.units)
  if (
    typeof chapterOf.get(inRoot(REPO, u.design)) !== "string" ||
    !chapterOf.get(inRoot(REPO, u.design))
  )
    throw new Error(
      `unit ${u.id}: its design ${u.design} has no chapter in args.designs (the skill copies file and chapter of every design from designs.json)`,
    );

/**
 * The values and the tools of the project come from its project file (projectFile of the input,
 * merged into args.project by merge-args.mjs --impl). The workflow says what runs, when and why,
 * and the project says what exactly runs.
 */
export const P = args.project;
if (!P || typeof P !== "object")
  throw new Error(
    "args.project is required: the input names projectFile, and merge-args.mjs --impl merges it",
  );
for (const k of [
  "runDirPrefix",
  "buildEnv",
  "formatCommands",
  "standards",
  "standardsCommitPaths",
  "benchCpus",
  "restCpus",
  "benchOutputs",
  "tools",
  "checkSteps",
] as const)
  if (P[k] === undefined || P[k] === "")
    throw new Error(`args.project.${k} is required (the project file carries it)`);
/** The tools of the project, resolved against the root. */
export const TOOL: Record<string, string> = {};
for (const k of ["checks", "worktreeSetup", "benchBuild", "benchRun", "regenerable"]) {
  if (typeof P.tools[k] !== "string" || !P.tools[k])
    throw new Error(`args.project.tools.${k} is required (the project file carries it)`);
  TOOL[k] = inRoot(REPO, P.tools[k]);
}
if (!Array.isArray(P.askKinds?.impl) || !P.askKinds.impl.length)
  throw new Error(
    "args.project.askKinds.impl needs the kinds of fact an implementer or a fixer may ask the adviser for",
  );
/**
 * The limits of the agents, of those that run code, of Opus, Fable, the measurements and the
 * asking, from the input or the project file.
 */
export const LIMITS = readLimits(args, P);
setLimits(LIMITS);
setUsageWatch(
  `${TOOLS}/usage-watch.mjs`,
  readUsageThreshold(args, P),
  readUsageThreshold(args, P, "usageWeekThreshold"),
);
setExecRoles(["implementer", "fixer", "measurer"]);
/** The kinds of fact an implementer or a fixer may ask the adviser for. */
export const ASK_KINDS = P.askKinds.impl;
/** The restarts of an implementer or a fixer after the adviser or the decision agent answered. */
export const MAX_RESTARTS = LIMITS.maxAskRounds;
/**
 * The replies of an implementer in a row that ask and change nothing new, after which the decision
 * agent is consulted. It bounds the restarts even where maxAskRounds is not set.
 */
export const STALL_ROUNDS = 3;
/** The consultations of one unit that may answer continue after such a halt. */
export const MAX_HALT_CONTINUES = 2;
/** The repairs of its lane that one unit may have before the lane stops. */
export const MAX_REPAIRS = 2;

/**
 * The reading of every agent but the runner: roles/common.md and roles/<role>.md of this workflow,
 * the project lists that merge-args.mjs --impl merged into args.rules (common, then the role's),
 * the goal file and the feedback copy of the unit or stage. The entry <outDir>/FEEDBACK.md of the
 * common list stands for that copy.
 */
export const ROLES = [
  "implementer",
  "reviewer",
  "wholeReviewer",
  "fixer",
  "decider",
  "adviser",
  "diagnoser",
  "measurer",
  "integrator",
  "recovery",
  "committer",
];
if (!args.rules || !Array.isArray(args.rules.common) || !args.rules.roles)
  throw new Error(
    "args.rules needs {common, roles}: pass the output of merge-args.mjs --impl on units.json",
  );
for (const r of ROLES)
  if (!Array.isArray(args.rules.roles[r]) || !args.rules.roles[r].length)
    throw new Error(
      `args.rules.roles.${r} needs the project rules of the ${r} (see roles/); rules.json carries them under implRoles`,
    );

/** The version without its dots. */
export const V = args.version.replace(/\./g, "");
/** The run directory, outside the project. */
export const ROOT = `${P.runDirPrefix}${V}`;
/** The directory of the check summaries and logs. */
export const OUT = `${ROOT}/chk`;
/**
 * The branch that the lanes and the first PR start from. The units that already have a commit in a
 * lane branch ({"<unit>": {lane, sha, extra}}) are not run again, and their commits are picked into
 * the PR as they are.
 */
export const BASE = args.base || P.base || "main";
/** The review rounds of a commit. */
export const UNIT_ROUNDS = 3;
/** The Sonnet rounds that confirm the fixes after an Opus or Fable review. */
export const CONFIRM_ROUNDS = 3;
/** The rounds of check and fix, unless the site of the checks sets them. */
export const CHECK_ROUNDS = 3;
/** The rounds of check and fix of a unit. */
export const UNIT_CHECK_ROUNDS = 2;
/**
 * The three limits of the run, each set by the input or the project file (the input first): lanes
 * in progress, units running across all lanes, heavy jobs at once.
 *
 * @param k - the name of the limit
 * @returns the limit, 4 by default
 */
export function limitArg(k: "maxLanes" | "maxUnits" | "maxHeavy") {
  const v = args[k] ?? P[k] ?? 4;
  if (!Number.isInteger(v) || v < 1)
    throw new Error(`args.${k} is a whole number of at least 1 (default 4)`);
  return v;
}
export const MAX_LANES = limitArg("maxLanes");
export const MAX_UNITS = limitArg("maxUnits");
export const MAX_HEAVY = limitArg("maxHeavy");
/** The model of every call of the recovery role (roles/recovery.md), which the rules leave open. */
export const RECOVERY_MODEL = "sonnet";
/** The model of the recovery role when it is called again for one unit. */
export const RECOVERY_AGAIN_MODEL = "opus";
/** The calls of the recovery role for one failed check before the lane stops. */
export const RECOVERY_TRIES = 2;
/**
 * The bench measures on its own cores and the other heavy jobs keep to the rest (a noise test chose
 * the split). args.benchAlone gives the bench the whole machine.
 */
export const BENCH_CPUS = P.benchCpus;
export const REST_CPUS = P.restCpus;
/** Whether the bench has cores of its own. */
export const PINNED = ![args.benchAlone, P.benchAlone].find((v) => typeof v === "boolean");
/** The files that two units that can run at the same time edit. */
export const sharedFiles = args.sharedFiles || [];
/** The names that the plugin gives to the models, by the word that a role names its model with. */
const MODEL_NAMES: Record<string, string> = {
  sonnet: "Claude Sonnet 5.6",
  haiku: "Claude Haiku 5.5",
  opus: "Claude Opus 5.6",
  fable: "Claude Fable 5.2",
};
/** The model that wrote a commit is named in its trailer: the project's `modelNames` over the plugin's. */
export const TRAILER: Record<string, string> = {
  ...MODEL_NAMES,
  ...Object.fromEntries(
    Object.entries(P.modelNames ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "",
    ),
  ),
};
/** The steps of the project's checks. A step that the summary lacks counts as failed. */
export const EXPECTED_STEPS = P.checkSteps;
/**
 * The build environment of an agent, with its build directory and its cores.
 *
 * @param target - the build directory of the agent
 * @returns the sentence of the prompt
 */
export function ENV(target: string) {
  return `${P.buildEnv.replaceAll("<target>", target)}${PINNED ? `. Run every build, test and check under taskset -c ${REST_CPUS}: the cores ${BENCH_CPUS} are kept for the bench` : ""}`;
}
