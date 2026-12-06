// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** One design of the round, or the units, as designs.json gives it. */
export interface DesignSpec {
  /** The letter of the design. */
  letter: string;
  /** The design file, relative to outDir. */
  file: string;
  /** The model of its writer. */
  model: "opus" | "fable" | "sonnet" | "haiku";
  /** What the design covers. */
  scope: string;
  /** Its chapter in the goal file. */
  chapter?: string;
}

/** The project rules each role reads, by role. */
export interface DesignRules {
  /** The files every agent reads. */
  common?: string[];
  /** The project rules of each role. */
  roles: Partial<Record<string, string[]>>;
}

/** What the design round reads of the project file. */
export interface DesignProject {
  /** The kinds of fact an agent may ask the adviser for, by round. */
  askKinds: { design: string[]; impl?: string[] };
  /** The agents at once, of any role, unless the input sets it. */
  maxAgents?: number;
  /** The agents at once whose role runs code, unless the input sets it. */
  maxExec?: number;
  /** The agents at once that the implementation round is expected to have, unless the input sets it. */
  planMaxAgents?: number;
  /** Of them, the agents that run code, unless the input sets it. */
  planMaxExec?: number;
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
  /** The upper bound of the measurement loop, unless the input sets it. */
  measureLoopMax?: number;
  /** The model of the reconciler (opus or sonnet), unless the input sets it. */
  reconcilerModel?: string;
}

/** The input of the design round: designs.json merged with the project rules. */
export interface DesignArgs {
  /** The version the round designs. */
  version: string;
  /** The decisions the designs take as final. */
  decisions?: string;
  /** The criteria the reviewers apply. */
  criteria?: string;
  /** The project, absolute. */
  root: string;
  /** The artifacts of the round, relative to root or absolute. */
  outDir: string;
  /** This workflow, relative to root or absolute. */
  flowDir: string;
  /** The tools both rounds share, relative to root or absolute. */
  toolsDir: string;
  /** The goal file of the round, relative to root or absolute. */
  goal: string;
  /** A random nonce of the run, which the token of each reading check is derived from. */
  nonce: string;
  /** The designs. */
  designs: DesignSpec[];
  /** The units of the implementation round. */
  units: DesignSpec;
  /** The project rules of the roles. */
  rules: DesignRules;
  /** The project file, merged into the input by merge-args.mjs. */
  project: DesignProject;
  /** The agents at once, of any role. */
  maxAgents?: number;
  /** The agents at once whose role runs code, at most maxAgents; 2 or maxAgents by default. */
  maxExec?: number;
  /**
   * The agents at once that the implementation round is expected to have, a hint for the units
   * writer; maxAgents by default.
   */
  planMaxAgents?: number;
  /** Of them, the agents that run code, a hint for the units writer; maxExec by default. */
  planMaxExec?: number;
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
  /** The environments a measurer runs in. */
  environments?: string[];
  /** The designs exist, so no writer runs. */
  skipWrite?: boolean;
  /** No measurement runs. */
  skipMeasure?: boolean;
  /** The model of the reconciler. */
  reconcilerModel?: string;
  /** The upper bound of the measurement loop. */
  measureLoopMax?: number;
}

/** The input of the Workflow call, checked by config.ts. */
if (typeof args !== "object" || args === null || Array.isArray(args))
  throw new Error(
    `this workflow is started by the skill: run /version-rounds:design <version>, which builds the input object (got ${args === undefined ? "no args" : Array.isArray(args) ? "an array" : args === null ? "null" : typeof args})`,
  );
const input = args as DesignArgs;

/** The export takes the name of the global, so a module that imports it reads the typed input. */
export { input as args };
