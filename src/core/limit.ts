// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { field } from "./schema.ts";

/** A gate that runs a task once fewer than its limit of tasks are running. */
export type Gate = <T>(fn: () => Promise<T>) => Promise<T>;

/** The model of an agent call; `measure` runs Sonnet under the measurement limit. */
export type Model = "opus" | "fable" | "sonnet" | "haiku" | "measure";

/** The limits of a run that are set by the input, by the project file or by default. */
export interface Limits {
  /** The agents at once, of any role. */
  maxAgents: number;
  /** The agents at once whose role runs code, at most `maxAgents`; by default 2 or `maxAgents`. */
  maxExec: number;
  /** The Opus agents at once. */
  maxOpus: number;
  /** The Fable agents at once. */
  maxFable: number;
  /** The measurement runs at once. */
  maxMeasure: number;
  /** The rounds of asking the adviser for one call, Infinity for no limit. */
  maxAskRounds: number;
}

/**
 * Builds a gate that runs at most `n` tasks at once, in the order they arrive.
 *
 * @param n - the number of tasks that may run at once
 * @returns the gate
 */
export function limit(n: number): Gate {
  let active = 0;
  const queue: Array<() => void> = [];
  return async (fn) => {
    if (active >= n) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

/** The limits when neither the input nor the project file sets them. */
const DEFAULTS: Limits = {
  maxAgents: 4,
  maxExec: 2,
  maxOpus: 2,
  maxFable: 1,
  maxMeasure: 3,
  maxAskRounds: Infinity,
};

/** The agents at once of each resource that an agent call takes a place of. */
const caps: Record<string, number> = {
  agents: DEFAULTS.maxAgents,
  exec: DEFAULTS.maxExec,
  opus: DEFAULTS.maxOpus,
  fable: DEFAULTS.maxFable,
  measure: DEFAULTS.maxMeasure,
};
/** The places of each resource in use. */
const used: Record<string, number> = {};
/** The calls that wait, in the order they arrived. */
const waiting: { needs: string[]; go: () => void }[] = [];

/** Starts each waiting call whose resources all have room, the earliest first. */
function pump() {
  for (let i = 0; i < waiting.length;) {
    const w = waiting[i];
    if (!w.needs.every((k) => (used[k] ?? 0) < caps[k])) {
      i++;
      continue;
    }
    waiting.splice(i, 1);
    for (const k of w.needs) used[k] = (used[k] ?? 0) + 1;
    w.go();
  }
}

/**
 * Runs an agent call once every resource it needs has room, and takes all of them at once, so a
 * call that waits holds no place. Every call takes a place of `agents`, a call that runs code one
 * of `exec`, and an Opus, Fable or measurement call one of its model.
 *
 * @param model - the model of the call
 * @param exec - whether the agent runs code
 * @param fn - the call
 * @returns what the call returns
 */
export async function admit<T>(model: Model, exec: boolean, fn: () => Promise<T>): Promise<T> {
  const needs = ["agents", ...(exec ? ["exec"] : []), ...(model in caps ? [model] : [])];
  await new Promise<void>((go) => {
    waiting.push({ needs, go });
    pump();
  });
  try {
    return await fn();
  } finally {
    for (const k of needs) used[k]--;
    pump();
  }
}

/**
 * Reads the limits of a run: the input first, then the project file, then the defaults. Each one is
 * a whole number of at least 1. `maxExec` set by neither is at most `maxAgents`, and one that is
 * set must not exceed it.
 *
 * @param input - the input of the Workflow call
 * @param project - the project file
 * @returns the limits
 * @throws when a limit is not a whole number of at least 1, or `maxExec` exceeds `maxAgents`
 */
export function readLimits(input: object, project: object | undefined): Limits {
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Limits)[]) {
    const v: unknown = field(input, k) ?? field(project, k) ?? DEFAULTS[k];
    if (v !== Infinity && (!Number.isInteger(v) || (v as number) < 1))
      throw new Error(
        `${k} is a whole number of at least 1 (the input or the project file sets it)`,
      );
    out[k] = v as number;
  }
  const execSet = (field(input, "maxExec") ?? field(project, "maxExec")) !== undefined;
  if (!execSet) out.maxExec = Math.min(out.maxExec, out.maxAgents);
  else if (out.maxExec > out.maxAgents)
    throw new Error(`maxExec (${out.maxExec}) is above maxAgents (${out.maxAgents})`);
  return out;
}

/**
 * Sets the limits of the agents, of those that run code, of Opus, Fable and the measurements. Call
 * it before the first agent.
 *
 * @param l - the limits
 */
export function setLimits(l: Limits) {
  caps.agents = l.maxAgents;
  caps.exec = l.maxExec;
  caps.opus = l.maxOpus;
  caps.fable = l.maxFable;
  caps.measure = l.maxMeasure;
}

/** Every file a runner writes for the script is written under this one lock. */
export const oneFile = limit(1);
