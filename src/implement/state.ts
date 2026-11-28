// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { BASE, LEDGER } from "./config.ts";
import { histOf, lineOf, plan, unitById } from "./plan.ts";

export const report = {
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
  // decisions that the owner reads afterwards, with their reasons, and features found technically impossible
  reportAfterwards: [],
  impossible: [],
  proposedStandards: [],
  // the suggestions of the reviewers and the departures from the design that the implementers declared
  suggestions: [],
  designDeviations: [],
  // every decision of the run, with its quoted basis and its entry in the decision record
  judgments: [],
  // what failed and the run went on, the tests and parts left out, the suppressions, the adviser calls, the consultations
  failures: [],
  leftOutTests: [],
  leftOutParts: [],
  suppressions: [],
  advice: [],
  consultations: [],
  stoppedLanes: [],
  // every change of the live plan (defer, move, split, rewind, the deferred dependents of a skip)
  planChanges: [],
  // one lane: the free disk before and after each clean and what it removed
  disk: [],
  // every call of the recovery role with its actions, the refused operations that the guard found, and how the
  // dependents of a skipped unit went on
  recovery: [],
  refused: [],
  cascade: [],
};
/**
 * ---------- the state of the run and the plan changes ---------- A unit's completion is a state
 * that can be set again (a rewind sets it back), not a promise that is resolved once: every change
 * of the state or of the plan wakes the waits, and each wait checks its condition again.
 */
export const records: Record<string, any> = {};
/**
 * Taken: the units that a lane loop took up (run, blocked or passed over as done); running: the
 * units inside runUnit
 */
export const taken = new Set();
export const running = new Set();
/**
 * Lane -> "started" | "ended" (no entry: waiting in the lane queue); idle: the lane waits for its
 * next unit
 */
export const laneState = {};
export const laneIdle = {};
/** The PRs whose stage started: their units are not changed and not rewound any more */
export const prStarted = new Set();
export let wake = null;
export let changed = new Promise((r) => (wake = r));
export const bump = () => {
  const w = wake;
  changed = new Promise((r) => (wake = r));
  w();
};
export const until = async (cond) => {
  while (!cond()) await changed;
};
export const setDone = (id, rec) => {
  records[id] = rec;
  bump();
  return rec;
};
export const unitsOf = (lane) => plan.units.filter((x) => x.lane === lane);
/**
 * The fork branches joined into their lane, the child worktrees made, and the commit that the own
 * commits of a line sit on when it has none yet (the start of a child worktree, or the commit that
 * a rebase put the line on)
 */
export const joined = new Set();
export const madeLines = new Set();
export const baseOf = {};
export const runBase = () => (guardStart && guardStart.branches[BASE]) || BASE;
export const inLane = (v) => v.branch === undefined || joined.has(lineOf(v));
export const shaBefore = (ids, id, counts) => {
  for (let i = ids.indexOf(id) - 1; i >= 0; i--)
    if (records[ids[i]] && records[ids[i]].sha && counts(unitById[ids[i]]))
      return records[ids[i]].sha;
  return null;
};
/**
 * The head a unit starts from: the commit of the last recorded unit before it on its line (a
 * branch, or the lane in the order of its commits, where a branch counts once it is joined), else
 * the commit the line sits on, else the run's base
 */
export const recordedHead = (lane, id) => {
  const u = unitById[id];
  const line = u ? lineOf(u) : lane;
  const ids =
    u && u.branch !== undefined
      ? plan.units.filter((v) => lineOf(v) === line).map((v) => v.id)
      : histOf[lane] || [];
  return shaBefore(ids, id, (v) => line !== lane || inLane(v)) || baseOf[line] || runBase();
};
/**
 * Ordering of lists that enter a prompt: by a stable key, never by the order in which parallel work
 * ended
 */
export const byKeys =
  (...ks) =>
  (a, b) => {
    for (const k of ks)
      if (String(a[k]) !== String(b[k])) return String(a[k]) < String(b[k]) ? -1 : 1;
    return 0;
  };
/** One line of the judgment list: the kind, the quoted basis and where it is recorded */
export const judged = (kind, unit, question, decision, d, lg) =>
  report.judgments.push({
    kind,
    unit,
    question,
    decision,
    basis: d.basis || "",
    quotes: (d.citations || []).map((c) => `${c.file}${c.line ? ":" + c.line : ""} "${c.quote}"`),
    measurements: (d.measurements || []).map((m) => `${m.id} (${m.file})`),
    recorded:
      lg && lg.ok ? `${LEDGER} ${lg.entry || ""}`.trim() : "not recorded: the ledger call failed",
  });
export let guardStart = null;
/** Sets the snapshot that every recovery and integrator call is compared with. */
export const setGuardStart = (snapshot) => {
  guardStart = snapshot;
};
export const slug = (x) => String(x).replace(/[^A-Za-z0-9]+/g, "-");
/** The reason of a rewind, by the unit that is done again; its implementer reads it. */
export const rewound = {};
/**
 * The throwaway worktrees of the audits, removed with force at the end (their edits are not kept)
 */
export const audits = new Set<string>();
