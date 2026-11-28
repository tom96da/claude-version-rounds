// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/** The options of one agent call. */
interface AgentOptions {
  /** The display label of the call. */
  label?: string;
  /** The progress group of the call. */
  phase?: string;
  /** The JSON Schema the final reply must satisfy. */
  schema?: object;
  /** The model of the call. */
  model?: string;
  /** The reasoning effort of the call. */
  effort?: string;
  /** Runs the agent in a fresh git worktree. */
  isolation?: "worktree";
  /** A custom subagent type. */
  agentType?: string;
}

/** Spawns a subagent and returns its validated reply, its final text, or null when it gave none. */
declare function agent(prompt: string, opts?: AgentOptions): Promise<any>;
/** Runs the tasks at once and returns their results, with null for a task that threw. */
declare function parallel(thunks: Array<() => Promise<any>>): Promise<any[]>;
/** Runs each item through every stage, with no barrier between the stages. */
declare function pipeline(
  items: any[],
  ...stages: Array<(prev: any, item: any, index: number) => any>
): Promise<any[]>;
/** Starts a progress group. */
declare function phase(title: string): void;
/** Emits a progress line. */
declare function log(message: string): void;
/** Runs another workflow inline and returns its result. */
declare function workflow(nameOrRef: string | { scriptPath: string }, args?: any): Promise<any>;
/** The input of the Workflow call. */
declare const args: any;
/** The token target of the turn. */
declare const budget: { total: number | null; spent(): number; remaining(): number };
