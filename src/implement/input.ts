// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "#core";

/** One unit of units.json: one commit, or a measurement, on its lane. */
export interface Unit {
  /** The id of the unit. */
  id: string;
  /** The design file the unit builds. */
  design: string;
  /** The section of the design. */
  section?: string;
  /** The model of its implementer. */
  model: Model;
  /** The lane the unit runs on. */
  lane: string;
  /** The fork branch of its lane that the unit runs on. */
  branch?: string;
  /** The units whose commits it needs. */
  needs: string[];
  /** The units it waits for without needing their commits. */
  after?: string[];
  /** A commit, or a measurement. */
  kind?: string;
  /** The title of its commit. */
  title: string;
  /** The paths it may change. */
  files: string[];
  /** The commands its implementer runs. */
  checks?: string[];
  /** The ids of the measurement requests it runs. */
  measureRequests: string[];
  /** Whether the unit measures the bench, and how. */
  bench?: string;
  /** The batch of its lane that one implementer builds in a row with the other units of it. */
  batch?: string;
}

/** One PR of units.json. */
export interface Pr {
  /** The id of the PR. */
  id: string;
  /** The branch of the PR. */
  branch: string;
  /** The units of the PR, in order. */
  units: string[];
  /** The title of the PR. */
  title?: string;
}

/** A unit that already has a commit in its lane branch. */
export interface DoneUnit {
  /** The lane of the unit. */
  lane: string;
  /** The commit of the unit. */
  sha: string;
  /** Anything else recorded for it. */
  extra?: unknown;
  /** The subject of the commit. */
  subject?: string;
  /** The step to resume the unit at, with its commit already on the lane; absent when finished. */
  at?: "review" | "checks" | "record";
}

/** A PR of an earlier run. */
export interface DonePr {
  commits: { unit: string; sha: string; message: string }[];
}

/** The project rules each role reads, by role. */
export interface ImplementRules {
  /** The files every agent reads. */
  common: string[];
  /** The project rules of each role. */
  roles: Record<string, string[]>;
}

/** What the implementation round reads of the project file. */
export interface ImplementProject {
  /** The prefix of the run directory. */
  runDirPrefix: string;
  /** The build environment of an agent, with `<target>` for its build directory. */
  buildEnv: string;
  /** The formatters an implementer runs. */
  formatCommands: string[];
  /** What the standards are and the directory of their submodules. */
  standards: { what: string; dir: string };
  /** The paths a standards commit may change. */
  standardsCommitPaths: string[];
  /** The cores of the bench. */
  benchCpus: string;
  /** The cores of every other heavy job. */
  restCpus: string;
  /** The build outputs the bench runs. */
  benchOutputs: string[];
  /** The tools of the project, relative to the project or absolute. */
  tools: Record<string, string>;
  /** The steps the checks print. */
  checkSteps: string[];
  /** The steps that the checks of a unit run (the whole repo checks of a PR run all); all when absent. */
  unitCheckSteps?: string[];
  /** The kinds of fact an agent may ask the adviser for, by round. */
  askKinds: { design?: string[]; impl: string[] };
  /** The agents at once, of any role, unless the input sets it. */
  maxAgents?: number;
  /** The agents at once whose role runs code, unless the input sets it. */
  maxExec?: number;
  /** The Opus agents at once, unless the input sets it. */
  maxOpus?: number;
  /** The Fable agents at once, unless the input sets it. */
  maxFable?: number;
  /** The measurement runs at once, unless the input sets it. */
  maxMeasure?: number;
  /**
   * The rounds of asking the adviser for one call, unless the input sets it; no limit when absent.
   */
  maxAskRounds?: number;
  /** The lanes in progress at once, unless the input sets it; 4 when absent. */
  maxLanes?: number;
  /** The units running at once across all lanes, unless the input sets it; 4 when absent. */
  maxUnits?: number;
  /** The heavy jobs at once, unless the input sets it; 4 when absent. */
  maxHeavy?: number;
  /** The branch the lanes start from, unless the input sets it; main when absent. */
  base?: string;
  /** The trailer that names the model of a commit, `{model}` for its name; Co-Authored-By when absent. */
  trailer?: string;
  /** The names that the trailer gives to the models, by `sonnet`, `opus`, `haiku` and `fable`; the plugin's when absent. */
  modelNames?: Partial<Record<"sonnet" | "opus" | "haiku" | "fable", string>>;
  /** The names (with `*`) of the branches that no agent may move; main, release/* and develop when absent. */
  protectedBranches?: string[];
  /** The free disk below which a lane stops, in GB, unless the input sets it. */
  minFreeGB?: number;
  /** What a clean removes from a lane target, unless the input sets it. */
  cleanTarget?: string;
  /** The bench gets the whole machine, unless the input sets it. */
  benchAlone?: boolean;
}

/** The input of the implementation round: units.json merged with the project file and rules. */
export interface ImplementArgs {
  /** The version the round builds. */
  version: string;
  /** The project, absolute. */
  root: string;
  /** The artifacts of the version, relative to root or absolute. */
  outDir: string;
  /** This workflow, relative to root or absolute. */
  flowDir: string;
  /** The tools both rounds share, relative to root or absolute. */
  toolsDir: string;
  /** The goal file of the version, relative to root or absolute. */
  goal: string;
  /** A random nonce of the run, which the token of each reading check is derived from. */
  nonce: string;
  /** The branch the lanes and the first PR start from. */
  base?: string;
  /** The decision record, relative to root or absolute. */
  ledger?: string;
  /** The files more than one unit changes. */
  sharedFiles?: string[];
  /** The units. */
  units: Unit[];
  /** The PRs. */
  prs: Pr[];
  /** The units that already have a commit. */
  done?: Record<string, DoneUnit>;
  /** The PRs that an earlier run built and reviewed; never the last PR (the whole review needs its stage). */
  donePrs?: Record<string, DonePr>;
  /**
   * The units of other lanes whose commits a line already holds, by line (`<lane>`, or
   * `<lane>+<branch>` for a fork branch). `tools/make-done.mjs` reads it from git, so a resumed run
   * does not integrate them again.
   */
  covered?: Record<string, string[]>;
  /** The fork lines whose join ran in an earlier run (read from git by `tools/make-done.mjs`). */
  joined?: string[];
  /** The fork lines that exist already, which the last cleanup removes with the others. */
  madeLines?: string[];
  /**
   * The commit a lane sits on below its own commits where that is not the base branch (read from
   * git by `tools/make-done.mjs`), which the history of the lane is checked from.
   */
  baseOf?: Record<string, string>;
  /** The designs, with their chapters in the goal file. */
  designs?: { file: string; chapter: string }[];
  /** The project rules of the roles. */
  rules: ImplementRules;
  /** The project file, merged into the input by merge-args.mjs. */
  project: ImplementProject;
  /** The lanes in progress at once. */
  maxLanes?: number;
  /** The units running at once. */
  maxUnits?: number;
  /** The heavy jobs at once. */
  maxHeavy?: number;
  /** The agents at once, of any role. */
  maxAgents?: number;
  /** The agents at once whose role runs code, at most maxAgents; 2 or maxAgents by default. */
  maxExec?: number;
  /** The Opus agents at once. */
  maxOpus?: number;
  /** The Fable agents at once. */
  maxFable?: number;
  /** The measurement runs at once. */
  maxMeasure?: number;
  /** The rounds of asking the adviser for one call; no limit when absent. */
  maxAskRounds?: number;
  /** The percent of the 5-hour session at which no new agent starts (90 by default, 0 for no watch). */
  usageThreshold?: number;
  /** The percent of the week at which no agent starts again and the round ends (95 by default, 0 for none). */
  usageWeekThreshold?: number;
  /** The free disk below which a lane stops, in GB. */
  minFreeGB?: number;
  /** What a clean removes from a lane target. */
  cleanTarget?: string;
  /** The unit whose build the bench compares with. */
  benchFrom?: string;
  /** The bench gets the whole machine. */
  benchAlone?: boolean;
}

/** The input of the Workflow call, checked by config.ts. */
if (typeof args !== "object" || args === null || Array.isArray(args))
  throw new Error(
    `this workflow is started by the skill: run /version-rounds:implement <version>, which builds the input object (got ${args === undefined ? "no args" : Array.isArray(args) ? "an array" : args === null ? "null" : typeof args})`,
  );
const input = args as ImplementArgs;

/** The export takes the name of the global, so a module that imports it reads the typed input. */
export { input as args };
