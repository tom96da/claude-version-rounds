// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { BASE, LEDGER } from "./config.ts";
import type { Unit } from "./input.ts";
import { histOf, lineOf, plan, prevInLane, unitById } from "./plan.ts";

/** An entry of the end report that the script only writes. */
export type ReportEntry = object;

/** The end report of the run. */
export interface Report {
  /** The commit of each unit. */
  commits: { unit: string; sha?: string; message: string }[];
  /** A PR, integrated or not. */
  prs: (
    | {
        pr: string;
        branch: string;
        integrated: true;
        commits: { unit: string; sha?: string; message: string }[];
        [field: string]: unknown;
      }
    | { pr: string; branch: string; integrated: false; [field: string]: unknown }
  )[];
  /** The checks over the whole version, once they ran. */
  final: ReportEntry | null;
  /** The commits of the PR branches as git lists them at the end. */
  finalCommits: unknown[];
  /** The findings the reviewers escalated to the decision agent. */
  decisions: { id: string; [field: string]: unknown }[];
  /** Whether the unit trailers were taken out of the PR branches, and how to do it when not. */
  marks?: { removed: boolean; note: string };
  /** What was left unresolved, by stage. */
  unresolved: { stage: string; id: string; [field: string]: unknown }[];
  /** The departures from a design that an implementer declared. */
  designDeviations: { unit: string; what: string; [field: string]: unknown }[];
  /** The consultations of the decision agent. */
  consultations: { choice: string; [field: string]: unknown }[];
}

/** The lists of the report that the script only writes. */
type WrittenLists = {
  [
    K in
      | "deviations"
      | "undeclared"
      | "rejected"
      | "unstable"
      | "blocked"
      | "failedUnits"
      | "needsMac"
      | "kept"
      | "needsSpecs"
      | "stepWarnings"
      | "bench"
      | "skipped"
      | "reportAfterwards"
      | "impossible"
      | "proposedStandards"
      | "suggestions"
      | "judgments"
      | "failures"
      | "leftOutTests"
      | "leftOutParts"
      | "suppressions"
      | "advice"
      | "stoppedLanes"
      | "planChanges"
      | "disk"
      | "recovery"
      | "refused"
      | "cascade"
  ]: ReportEntry[];
};
/** What the run knows of a unit once it ended. */
export interface UnitRecord {
  /** The id of the unit. */
  unit: string;
  /** The lane of the unit. */
  lane?: string;
  /** The commit of the unit. */
  sha?: string;
  /** The subject of the commit. */
  subject?: string;
  /** Anything else recorded for a unit done in an earlier run. */
  extra?: unknown;
  /** The unit did not end with a commit. */
  failed?: boolean;
  /** Its lane stopped. */
  stopped?: boolean;
  /** The decision agent skipped it. */
  skipped?: boolean;
  /** What held it back. */
  blockedBy?: string;
  /** The skipped unit it went with. */
  skippedWith?: string;
  /** The unit it was deferred after. */
  deferred?: string;
  /** Where its edits were saved. */
  saved?: string;
  /** The kind of a unit that commits nothing. */
  kind?: string;
  /** The clean after the unit. */
  disk?: ReportEntry;
}

/** The branches, worktrees and remote at the start of the run. */
export interface Snapshot {
  /** The sha of each branch. */
  branches: Record<string, string>;
}

/** The end report of the run, filled while it runs. */
export const report: Report & WrittenLists = {
  commits: [],
  deviations: [],
  undeclared: [],
  rejected: [],
  unresolved: [],
  unstable: [],
  blocked: [],
  failedUnits: [],
  needsMac: [],
  prs: [],
  final: null,
  kept: [],
  decisions: [],
  needsSpecs: [],
  stepWarnings: [],
  finalCommits: [],
  bench: [],
  skipped: [],
  // decisions that the user reads afterwards, with their reasons, and features found
  // technically impossible
  reportAfterwards: [],
  impossible: [],
  proposedStandards: [],
  // the suggestions of the reviewers and the departures from the design that the
  // implementers declared
  suggestions: [],
  designDeviations: [],
  // every decision of the run, with its quoted basis and its entry in the decision record
  judgments: [],
  // what failed and the run went on, the tests and parts left out, the suppressions, the adviser
  // calls, the consultations
  failures: [],
  leftOutTests: [],
  leftOutParts: [],
  suppressions: [],
  advice: [],
  consultations: [],
  stoppedLanes: [],
  // every change of the live plan (defer, move, split, rewind, the deferred dependents of a skip)
  planChanges: [],
  // with one lane, the free disk before and after each clean and what it removed
  disk: [],
  // every call of the recovery role with its actions, the refused operations that the guard found,
  // and how the dependents of a skipped unit went on
  recovery: [],
  refused: [],
  cascade: [],
};
/** What the run knows of each unit once it ended. A rewind can take a record back. */
export const records: Record<string, UnitRecord> = {};
/** The units that a lane loop took up (run, blocked or passed over as done). */
export const taken = new Set<string>();
/** The units inside runUnit. */
export const running = new Set<string>();
/** The lanes that started or ended; a lane without an entry waits in the lane queue. */
export const laneState: Record<string, "started" | "ended"> = {};
/** The lanes that wait for their next unit. */
export const laneIdle: Record<string, boolean> = {};
/** The PRs whose stage started, whose units are not changed and not rewound any more. */
export const prStarted = new Set<string>();
/** The fork branches joined into their lane. */
export const joined = new Set<string>();
/** The child worktrees that were made. */
export const madeLines = new Set<string>();
/**
 * The commit that the own commits of a line sit on when it has none yet (the start of a child
 * worktree, or the commit that a rebase put the line on).
 */
export const baseOf: Record<string, string> = {};
/**
 * The snapshot of the start of the run, which every recovery and integrator call is compared with.
 */
export let guardStart: Snapshot | null = null;
/** The reason of a rewind, by the unit that is done again; its implementer reads it. */
export const rewound: Record<string, string> = {};
/**
 * The place where the edits of an unit are saved, by the unit that goes on after its lane was
 * rebased onto a unit it needs now (the plan choice need); they are put back after the rebase.
 */
export const restoreOf: Record<string, string> = {};
/** The repairs of the lane that each unit has had. */
export const repairs: Record<string, number> = {};
/** The throwaway worktrees of the audits, removed with force at the end without their edits. */
export const audits = new Set<string>();
/**
 * A unit's completion is a state that a rewind can set back. Every change of the state or of the
 * plan wakes the waits through `bump`, and each wait checks its condition again.
 */
export let wake: () => void = () => {};
/** Resolves at the next change of the state or of the plan. */
export let changed = new Promise<void>((r) => (wake = r));
/** Wakes every wait after a change of the state or of the plan. */
export function bump() {
  const w = wake;
  changed = new Promise<void>((r) => (wake = r));
  w();
}
/**
 * Waits until a condition holds, checking it again at every change of the state or of the plan.
 *
 * @param cond - the condition
 */
export async function until(cond: () => unknown) {
  while (!cond()) await changed;
}
/**
 * Records how a unit ended and wakes the waits.
 *
 * @param id - the unit
 * @param rec - its record
 * @returns the record
 */
export function setDone(id: string, rec: UnitRecord) {
  records[id] = rec;
  bump();
  return rec;
}
/**
 * Sets the snapshot that every recovery and integrator call is compared with.
 *
 * @param snapshot - the snapshot
 */
export function setGuardStart(snapshot: Snapshot) {
  guardStart = snapshot;
}
/**
 * The units of a lane, in the order of the plan.
 *
 * @param lane - the lane
 * @returns the units
 */
export function unitsOf(lane: string) {
  return plan.units.filter((x) => x.lane === lane);
}
/** The commit the run started from, the base branch at the start of the run. */
export function runBase() {
  return (guardStart && guardStart.branches[BASE]) || BASE;
}
/**
 * Whether a unit's commit is in its lane, which a fork branch is once it is joined.
 *
 * @param v - the unit
 * @returns whether its commit is in its lane
 */
export function inLane(v: Unit) {
  return v.branch === undefined || joined.has(lineOf(v));
}
/**
 * The commit of the last recorded unit before a unit in a list that counts, or null.
 *
 * @param ids - the units in their order
 * @param id - the unit
 * @param counts - whether a unit before it counts
 * @returns the commit, or null
 */
export function shaBefore(ids: string[], id: string, counts: (u: Unit) => boolean) {
  for (let i = ids.indexOf(id) - 1; i >= 0; i--)
    if (records[ids[i]] && records[ids[i]].sha && counts(unitById[ids[i]]))
      return records[ids[i]].sha;
  return null;
}
/**
 * The head a unit starts from, which is the commit of the last recorded unit before it on its line
 * (a branch, or the lane in the order of its commits, where a branch counts once it is joined),
 * else the commit the line sits on, else the run's base.
 *
 * @param lane - the lane
 * @param id - the unit
 * @returns the commit
 */
export function recordedHead(lane: string, id: string) {
  const u = unitById[id];
  const line = u ? lineOf(u) : lane;
  return (
    shaBefore(orderOf(lane, id), id, (v) => line !== lane || inLane(v)) || baseOf[line] || runBase()
  );
}
/** The units of the line of a unit, in the order of their commits. */
function orderOf(lane: string, id: string) {
  const u = unitById[id];
  return u && u.branch !== undefined
    ? plan.units.filter((v) => lineOf(v) === lineOf(u)).map((v) => v.id)
    : histOf[lane] || [];
}
/**
 * The recorded units whose commits the line of a unit holds before it.
 *
 * @param lane - the lane
 * @param id - the unit
 * @returns the units, in the order of their commits
 */
export function recordedBefore(lane: string, id: string) {
  const ids = orderOf(lane, id);
  const own = unitById[id]?.branch === undefined;
  const mine = ids
    .slice(0, ids.indexOf(id))
    .filter((v) => records[v]?.sha && (!own || inLane(unitById[v])));
  if (own) return mine;
  // a fork line stands on the lane units up to the one that it forks from, and a repair may write
  // their commits again
  const base = prevInLane[ids[0]!]?.[0];
  const inOrder = histOf[lane] || [];
  const upTo = base ? inOrder.slice(0, inOrder.indexOf(base) + 1) : [];
  return [...upTo.filter((v) => records[v]?.sha && inLane(unitById[v])), ...mine];
}
/**
 * Orders a list that enters a prompt by stable keys, never by the order in which parallel work
 * ended.
 *
 * @param ks - the keys, the first one first
 * @returns the compare function
 */
export function byKeys<T>(...ks: (keyof T)[]) {
  return (a: T, b: T) => {
    for (const k of ks)
      if (String(a[k]) !== String(b[k])) return String(a[k]) < String(b[k]) ? -1 : 1;
    return 0;
  };
}
/**
 * Adds one line to the judgment list, with the kind, the quoted basis and where it is recorded.
 *
 * @param kind - the kind of the decision
 * @param unit - the unit or stage
 * @param question - the question
 * @param decision - the decision
 * @param d - the basis of the decision
 * @param lg - the entry of the decision record, or null when it was not appended
 */
export function judged(
  kind: string,
  unit: string,
  question: string,
  decision: string,
  d: {
    basis?: string;
    citations?: { file: string; line?: number; quote: string }[];
    measurements?: { id: string; file: string }[];
  },
  lg: { entry: string } | null,
) {
  return report.judgments.push({
    kind,
    unit,
    question,
    decision,
    basis: d.basis || "",
    quotes: (d.citations || []).map((c) => `${c.file}${c.line ? ":" + c.line : ""} "${c.quote}"`),
    measurements: (d.measurements || []).map((m) => `${m.id} (${m.file})`),
    recorded: lg ? `${LEDGER} ${lg.entry}` : "not recorded: the ledger call failed",
  });
}
/**
 * A value in a form that fits a label or a file name.
 *
 * @param x - the value
 * @returns the value with every run of other characters as one hyphen
 */
export function slug(x: unknown) {
  return String(x).replace(/[^A-Za-z0-9]+/g, "-");
}
