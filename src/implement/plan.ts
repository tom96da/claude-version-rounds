// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DIR, ROOT } from "./config.ts";
import type { Pr, Unit } from "./input.ts";
import { args } from "./input.ts";

/**
 * The live plan, the master of the plan during the run, built from units.json: the lanes, the
 * order of the units, the PRs and the branches. Every value derived from it is computed again after
 * every change (derive); a change holds only after a runner wrote it to units.run.json and
 * check-units.mjs passed it (planCandidate).
 */
export const plan: { units: Unit[]; prs: Pr[] } = {
  units: clone(args.units),
  prs: clone(args.prs),
};

/** Whether the plan has one lane. */
export const ONE_LANE = new Set(args.units.map((u) => u.lane)).size === 1;

/**
 * The values derived from the plan: each unit by id, the lanes, the unit before each unit on its
 * line, the dependency order and the order of the commits of each lane.
 */
export let unitById: Record<string, Unit>,
  lanes: string[],
  prevInLane: Record<string, string[]>,
  topoIndex: Record<string, number>,
  histOf: Record<string, string[]>;

/** The PR whose last unit (in the order of the plan) is this unit, with one lane. */
export let prAt: Record<string, Pr> = {};

/** The file of the live plan after a change. */
export const PLAN_RUN = `${DIR}/units.run.json`;

/** The warnings of the live-plan checks and of the lane queue. */
export const planWarnings: { after: string; warning: string }[] = [];

derive();

/**
 * A deep copy of a JSON value.
 *
 * @param x - the value
 * @returns the copy
 */
export function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}

/**
 * The line a unit runs on: its lane, or the child worktree "<lane>+<branch>" of its fork branch
 * ("+" is in no lane name).
 *
 * @param u - the unit
 * @returns the line
 */
export function lineOf(u: Unit) {
  return u.branch === undefined ? u.lane : `${u.lane}+${u.branch}`;
}

/** Computes the values derived from the plan again. */
export function derive() {
  unitById = Object.fromEntries(plan.units.map((u) => [u.id, u]));
  lanes = [...new Set(plan.units.map((u) => u.lane))];
  // the unit before a unit in its lane counts as a dependency, since its commit is built on that
  // unit's commit; the first unit of a branch follows the lane unit before the fork, a lane unit
  // skips the branch units before it, and a join follows the last unit of every branch it needs
  // (check-units.mjs orders them the same way)
  prevInLane = {};
  const trunk: Record<string, string> = {};
  const tip: Record<string, string> = {};
  const branchKey = (u: Unit) => (u.branch === undefined ? null : lineOf(u));
  for (const u of plan.units) {
    const b = branchKey(u);
    const prev = b && tip[b] ? tip[b] : trunk[u.lane];
    prevInLane[u.id] = prev ? [prev] : [];
    if (b) tip[b] = u.id;
    else trunk[u.lane] = u.id;
  }
  for (const u of plan.units)
    if (!branchKey(u))
      for (const n of u.needs) {
        const k = unitById[n] && unitById[n].lane === u.lane && branchKey(unitById[n]);
        if (k && !prevInLane[u.id].includes(tip[k])) prevInLane[u.id].push(tip[k]);
      }
  // the order of the commits of each lane, which check-units.mjs uses too: the units without a
  // branch in the order of the plan, and before a join the units of the branches it joins in the
  // order of the plan, as the join cherry-picks them into the lane there
  histOf = {};
  for (const l of lanes) {
    const out: string[] = [];
    const add = (keys: Set<string | null>) => {
      for (const v of plan.units) if (keys.has(branchKey(v)) && !out.includes(v.id)) out.push(v.id);
    };
    for (const v of plan.units.filter((x) => x.lane === l && !branchKey(x))) {
      add(
        new Set(
          v.needs
            .filter((n) => unitById[n] && unitById[n].lane === l && branchKey(unitById[n]))
            .map((n) => branchKey(unitById[n])),
        ),
      );
      out.push(v.id);
    }
    for (const v of plan.units) if (v.lane === l && branchKey(v)) add(new Set([branchKey(v)]));
    histOf[l] = out;
  }
  // dependency order of all units
  topoIndex = {};
  const seenT = new Set();
  const visitT = (id: string) => {
    if (seenT.has(id)) return;
    seenT.add(id);
    for (const n of depsOf(id)) visitT(n);
    topoIndex[id] = Object.keys(topoIndex).length;
  };
  for (const u of plan.units) visitT(u.id);
  prAt = {};
  if (ONE_LANE) {
    const order = Object.fromEntries(histOf[lanes[0]].map((id, i) => [id, i]));
    for (const pr of plan.prs) {
      const last = [...pr.units].sort((a, b) => order[a] - order[b]).pop();
      if (last) prAt[last] = pr;
    }
  }
}

/**
 * The units a unit needs, with the unit before it on its line.
 *
 * @param id - the unit
 * @returns the ids of those units
 */
export function depsOf(id: string) {
  return [...unitById[id].needs, ...prevInLane[id]];
}

/**
 * The units a unit waits for: its needs, its order dependencies and the units before it in its
 * lane.
 *
 * @param id - the unit
 * @returns the ids of those units
 */
export function waitsOf(id: string) {
  return [...depsOf(id), ...(unitById[id].after || [])];
}

/**
 * Every unit that a unit needs, directly or through other units.
 *
 * @param u - the unit
 * @returns the ids of those units
 */
export function needClosure(u: Unit) {
  const out = new Set<string>();
  const walk = (id: string) => {
    for (const n of depsOf(id))
      if (!out.has(n)) {
        out.add(n);
        walk(n);
      }
  };
  walk(u.id);
  return out;
}

/**
 * The units that need a unit through needs, directly or through other units, which are the
 * dependents of a skip.
 *
 * @param id - the unit
 * @returns each dependent, and whether its needs name the unit
 */
export function dependentsOf(id: string) {
  const reach = (x: string, seen = new Set<string>()) => {
    for (const n of unitById[x].needs)
      if (!seen.has(n)) {
        seen.add(n);
        reach(n, seen);
      }
    return seen;
  };
  return plan.units
    .filter((v) => v.id !== id && reach(v.id).has(id))
    .map((v) => ({ unit: v.id, direct: v.needs.includes(id) }));
}

/**
 * The worktree of a lane or line.
 *
 * @param lane - the lane or line
 * @returns the path of the worktree
 */
export function wtOf(lane: string) {
  return `${ROOT}/wt/${lane}`;
}

/**
 * The build directory of a lane or line.
 *
 * @param lane - the lane or line
 * @returns the path of the build directory
 */
export function targetOf(lane: string) {
  return `${ROOT}/target-${lane}`;
}

/**
 * The PR that holds a unit.
 *
 * @param prs - the PRs
 * @param id - the unit
 * @returns the PR, or undefined
 */
export function prOf(prs: Pr[], id: string) {
  return prs.find((p) => p.units.includes(id));
}

/**
 * A unit deferred behind another goes right behind it in the table; it waits for it by `after` when
 * that one is in another lane, and it moves into the latest PR among its own, the one of the unit
 * it goes behind and the one of the unit before it in its lane (a deferred unit that passes the
 * last unit of its PR moves on).
 *
 * @param units - the units of the candidate plan
 * @param prs - the PRs of the candidate plan
 * @param id - the unit to defer
 * @param behind - the unit it goes behind
 * @returns the move of the unit to another PR, or "" when it stays in its PR
 */
export function deferIn(units: Unit[], prs: Pr[], id: string, behind: string) {
  const at = (x: string) => units.findIndex((u) => u.id === x);
  const [x] = units.splice(at(id), 1);
  units.splice(at(behind) + 1, 0, x);
  const y = units[at(behind)];
  if (y.lane !== x.lane && !x.needs.includes(behind) && !(x.after || []).includes(behind))
    x.after = [...(x.after || []), behind];
  const own = prOf(prs, id);
  if (!own) return "";
  const before = units
    .slice(0, at(id))
    .filter((u) => u.lane === x.lane && prOf(prs, u.id))
    .pop();
  const into = [prOf(prs, behind), before && prOf(prs, before.id)]
    .filter((p) => p !== undefined)
    .reduce((a, p) => (prs.indexOf(p) > prs.indexOf(a) ? p : a), own);
  if (into === own) return "";
  own.units = own.units.filter((u) => u !== id);
  into.units.push(id);
  return `${id} moves from ${own.id} to ${into.id}`;
}

/**
 * A unit that needs other units from now on: they go into its needs and out of its after, and it
 * goes behind the last of them in the table (and into their PR) when it is before it.
 *
 * @param units - the units of the candidate plan
 * @param prs - the PRs of the candidate plan
 * @param id - the unit that needs
 * @param adds - the units it needs from now on
 * @returns the move of the unit to another PR, or "" when it stays where it is
 */
export function needIn(units: Unit[], prs: Pr[], id: string, adds: string[]) {
  const at = (x: string) => units.findIndex((u) => u.id === x);
  const last = adds.reduce((a, b) => (at(b) > at(a) ? b : a));
  const moved = at(id) < at(last) ? deferIn(units, prs, id, last) : "";
  const x = units[at(id)];
  x.needs = [...x.needs, ...adds.filter((n) => !x.needs.includes(n))];
  if (x.after) x.after = x.after.filter((n) => !adds.includes(n));
  return moved;
}

/**
 * Sorts the units of each PR in the order of the table.
 *
 * @param units - the units in the order of the table
 * @param prs - the PRs
 */
export function sortPrs(units: Unit[], prs: Pr[]) {
  const pos = Object.fromEntries(units.map((u, i) => [u.id, i]));
  for (const p of prs) p.units.sort((a, b) => pos[a] - pos[b]);
}

/**
 * Every unit that a unit waits for, by needs, after and the lane order, directly or not.
 *
 * @param id - the unit
 * @param seen - the units found so far
 * @returns the ids of those units
 */
export function closureAll(id: string, seen = new Set<string>()) {
  for (const n of waitsOf(id))
    if (unitById[n] && !seen.has(n)) {
      seen.add(n);
      closureAll(n, seen);
    }
  return seen;
}
