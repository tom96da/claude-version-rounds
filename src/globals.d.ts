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

/** Spawns a subagent and returns its reply in the form of the schema, or null when it gave none. */
declare function agent<const S extends object>(
  prompt: string,
  opts: AgentOptions & { schema: S },
): Promise<import("./core/schema.ts").FromSchema<S> | null>;
/** Spawns a subagent and returns its final text, or null when it gave none. */
declare function agent(prompt: string, opts?: AgentOptions): Promise<string | null>;
/** Runs the tasks at once and returns their results, with null for a task that threw. */
declare function parallel<T>(thunks: Array<() => Promise<T>>): Promise<Array<T | null>>;
/** Runs each item through every stage, with no barrier between the stages. */
declare function pipeline<I>(
  items: I[],
  ...stages: Array<(prev: unknown, item: I, index: number) => unknown>
): Promise<unknown[]>;
/** Starts a progress group. */
declare function phase(title: string): void;
/** Emits a progress line. */
declare function log(message: string): void;
/** Runs another workflow inline and returns its result. */
declare function workflow(
  nameOrRef: string | { scriptPath: string },
  args?: unknown,
): Promise<unknown>;
/** The input of the Workflow call. */
declare const args: unknown;
/** The token target of the turn. */
declare const budget: { total: number | null; spent(): number; remaining(): number };
