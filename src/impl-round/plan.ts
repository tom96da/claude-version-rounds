// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DIR, REPO, ROOT, TOOLS } from "./config.ts";
import { appendLedger } from "./core/decision/ledger.ts";
import { oneFile } from "../core/limit.ts";
import { run } from "./core/run.ts";
import { judged } from "./decide.ts";
import { slug } from "./recovery.ts";
import { GIT_SCHEMA } from "./schemas.ts";
import { bump, laneState, prStarted, records, report, running, unitsOf } from "./state.ts";

/**
 * ---------- the live plan ---------- The master of the plan during the run, built from units.json:
 * the lanes, the order of the units, the PRs and the branches. Every value derived from it is
 * computed again after every change (derive); a change holds only after a runner wrote it to
 * units.run.json and check-units.mjs passed it (planCandidate).
 */
export const clone = (x) => JSON.parse(JSON.stringify(x));
/**
 * The line a unit runs on: its lane, or the child worktree "<lane>+<branch>" of its fork branch
 * ("+" is in no lane name)
 */
export const lineOf = (u) => (u.branch === undefined ? u.lane : `${u.lane}+${u.branch}`);
export const plan = { units: clone(args.units), prs: clone(args.prs) };
export const ONE_LANE = new Set(args.units.map((u) => u.lane)).size === 1;
export let unitById, lanes, prevInLane, topoIndex, histOf;
/** The PR whose last unit (in the order of the plan) is this unit, with one lane */
export let prAt = {};
export const derive = () => {
  unitById = Object.fromEntries(plan.units.map((u) => [u.id, u]));
  lanes = [...new Set(plan.units.map((u) => u.lane))];
  // the unit before a unit in its lane counts as a dependency, since its commit is built on that unit's commit; as in
  // check-units.mjs the first unit of a branch follows the lane unit before the fork, a lane unit skips the branch units
  // before it, and a join follows the last unit of every branch it needs
  prevInLane = {};
  const trunk = {};
  const tip = {};
  const branchKey = (u) => (u.branch === undefined ? null : lineOf(u));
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
  // the order of the commits of each lane, as in check-units.mjs: the units without a branch in the order of the plan, and
  // before a join the units of the branches it joins, whose commits are cherry-picked into the lane there
  histOf = {};
  for (const l of lanes) {
    const out = [];
    const add = (k) => {
      for (const v of plan.units) if (branchKey(v) === k && !out.includes(v.id)) out.push(v.id);
    };
    for (const v of plan.units.filter((x) => x.lane === l && !branchKey(x))) {
      for (const n of v.needs)
        if (unitById[n] && unitById[n].lane === l && branchKey(unitById[n]))
          add(branchKey(unitById[n]));
      out.push(v.id);
    }
    for (const v of plan.units) if (v.lane === l && branchKey(v)) add(branchKey(v));
    histOf[l] = out;
  }
  // dependency order of all units
  topoIndex = {};
  const seenT = new Set();
  const visitT = (id) => {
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
};
export const depsOf = (id) => [...unitById[id].needs, ...prevInLane[id]];
/**
 * The units a unit waits for: its needs, its order dependencies and the units before it in its lane
 */
export const waitsOf = (id) => [...depsOf(id), ...(unitById[id].after || [])];
derive();
export const needClosure = (u) => {
  const out = new Set<string>();
  const walk = (id) => {
    for (const n of depsOf(id))
      if (!out.has(n)) {
        out.add(n);
        walk(n);
      }
  };
  walk(u.id);
  return out;
};
/**
 * The units that need a unit through needs, directly or through other units: the dependents of a
 * skip
 */
export const dependentsOf = (id) => {
  const reach = (x, seen = new Set()) => {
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
};
export const wtOf = (lane) => `${ROOT}/wt/${lane}`;
export const targetOf = (lane) => `${ROOT}/target-${lane}`;
export const PLAN_RUN = `${DIR}/units.run.json`;
export const planWarnings = [];
export let knownWarnings = new Set();
export const planFile = (p) => ({
  ...Object.fromEntries(
    Object.entries(args).filter(([k]) => !["rules", "units", "prs", "done"].includes(k)),
  ),
  prs: p.prs,
  units: p.units,
});
/**
 * A runner writes the candidate and runs check-units.mjs on it; only a candidate without errors
 * becomes units.run.json. The file is for the report and for a later run; this run never reads it
 * back.
 */
export let planSeq = 0;
export const checkPlan = async (cand, why) => {
  const next = `${DIR}/units.run.next.json`;
  const r = await oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Run this command exactly as written, run no other command and edit nothing else, and return the last line it prints (one JSON line), unchanged, as "note" with ok true:
cat > ${next} <<'PLAN_JSON'
${JSON.stringify(planFile(cand))}
PLAN_JSON
node ${TOOLS}/check-units.mjs ${next} ${REPO}; rc=$?; if [ $rc = 0 ]; then mv ${next} ${PLAN_RUN}; else rm -f ${next}; fi`,
      { label: `plan ${++planSeq} ${slug(why)}`, phase: "Decide", schema: GIT_SCHEMA },
    ),
  );
  try {
    const v = JSON.parse(String(r.note).trim().split("\n").pop());
    return { ok: v.ok === true, errors: v.errors || [], warnings: v.warnings || [] };
  } catch {
    return {
      ok: false,
      errors: [`the check of the plan gave no JSON: ${r ? r.note : "no answer"}`],
      warnings: [],
    };
  }
};
export const prOf = (prs, id) => prs.find((p) => p.units.includes(id));
/**
 * A unit deferred behind another goes right behind it in the table; it waits for it by `after` when
 * that one is in another lane, and it moves into the latest PR among its own, the one of the unit
 * it goes behind and the one of the unit before it in its lane (a deferred unit that passes the
 * last unit of its PR moves on)
 */
export const deferIn = (units, prs, id, behind) => {
  const at = (x) => units.findIndex((u) => u.id === x);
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
    .filter(Boolean)
    .reduce((a, p) => (prs.indexOf(p) > prs.indexOf(a) ? p : a), own);
  if (into === own) return "";
  own.units = own.units.filter((u) => u !== id);
  into.units.push(id);
  return `${id} moves from ${own.id} to ${into.id}`;
};
export const sortPrs = (units, prs) => {
  const pos = Object.fromEntries(units.map((u, i) => [u.id, i]));
  for (const p of prs) p.units.sort((a, b) => pos[a] - pos[b]);
};
/**
 * The units of a lane that depend on a unit, by needs, after and the lane order, directly or not
 */
export const closureAll = (id, seen = new Set()) => {
  for (const n of waitsOf(id))
    if (unitById[n] && !seen.has(n)) {
      seen.add(n);
      closureAll(n, seen);
    }
  return seen;
};
/** D: the answer, t: the ticket ({unit, own, lane}). Returns {problem} or the checked change. */
export const planCandidate = async (d, t): Promise<any> => {
  const target = String(d.target || "").trim() || t.unit;
  const x = unitById[target];
  if (!x) return { problem: `${target} is not a unit of the plan` };
  if (d.choice === "rewind") {
    if (x.lane !== t.lane) return { problem: `${target} is not a unit of the lane ${t.lane}` };
    const ids = unitsOf(x.lane).map((v) => v.id);
    if (t.own && ids.indexOf(target) > ids.indexOf(t.own))
      return { problem: `${target} comes after ${t.own} in its lane` };
    // the fork branches of the lane go with the range: a branch with a unit in it, or whose join is in it, is done again
    const cut = ids.slice(ids.indexOf(target));
    const joins = (j, v) =>
      unitById[j].branch === undefined &&
      unitById[j].needs.some((n) => unitById[n] && lineOf(unitById[n]) === lineOf(v));
    const keys = new Set(
      unitsOf(x.lane)
        .filter(
          (v) => v.branch !== undefined && (cut.includes(v.id) || cut.some((j) => joins(j, v))),
        )
        .map(lineOf),
    );
    const range = ids.filter((id) => cut.includes(id) || keys.has(lineOf(unitById[id])));
    const other = plan.units
      .filter((v) => v.lane !== x.lane && [...closureAll(v.id)].some((id) => range.includes(id)))
      .map((v) => v.id);
    if (other.length)
      return {
        problem: `units of other lanes depend on the range ${range.join(", ")}: ${other.join(", ")}`,
      };
    const crossed = plan.prs
      .filter((p) => prStarted.has(p.id) && p.units.some((id) => range.includes(id)))
      .map((p) => p.id);
    if (crossed.length)
      return {
        problem: `the stage of ${crossed.join(", ")}, which holds units of the range ${range.join(", ")}, has started`,
      };
    return { rewind: { target, range, lane: x.lane } };
  }
  if (target !== t.own && records[target])
    return {
      problem: `${target} has ${records[target].sha ? "a commit" : "a result"} already, so it is not changed`,
    };
  if (target !== t.own && running.has(target)) return { problem: `${target} is running` };
  const units = clone(plan.units);
  const prs = clone(plan.prs);
  const notes = [];
  if (d.choice === "defer") {
    const behind = String(d.after || "").trim();
    if (!unitById[behind] || behind === target)
      return { problem: `defer names no other unit of the plan to go behind (after: "${behind}")` };
    notes.push(`${target} goes behind ${behind}`, deferIn(units, prs, target, behind));
  }
  if (d.choice === "move") {
    const lane = String(d.lane || "").trim() || x.lane;
    const pr = String(d.pr || "").trim();
    if (lane !== x.lane && !lanes.includes(lane))
      return { problem: `${lane} is not a lane of the plan` };
    if (laneState[lane] === "ended") return { problem: `the lane ${lane} has ended` };
    if (pr && !prs.some((p) => p.id === pr)) return { problem: `${pr} is not a PR of the plan` };
    if (lane === x.lane && (!pr || (prOf(prs, target) || {}).id === pr))
      return { problem: "move names no other lane and no other PR" };
    if (lane !== x.lane) {
      const [u] = units.splice(
        units.findIndex((v) => v.id === target),
        1,
      );
      u.lane = lane;
      const last = units.map((v) => v.lane).lastIndexOf(lane);
      units.splice(last + 1, 0, u);
      notes.push(`${target} moves to the lane ${lane}`);
    }
    if (pr && (prOf(prs, target) || {}).id !== pr) {
      const own = prOf(prs, target);
      if (own) own.units = own.units.filter((v) => v !== target);
      prs.find((p) => p.id === pr).units.push(target);
      notes.push(`${target} moves to ${pr}`);
    }
  }
  if (d.choice === "split") {
    const parts = d.parts || [];
    if (
      parts.length < 2 ||
      parts.some((p) => !String(p.title || "").trim() || !(p.files || []).length)
    )
      return { problem: "split needs two parts or more, each with a title and its files" };
    const ids = parts.map((_, i) => `${target}-${i + 1}`);
    const taken2 = ids.filter((id) => unitById[id]);
    if (taken2.length) return { problem: `the ids ${taken2.join(", ")} exist already` };
    const at = units.findIndex((v) => v.id === target);
    const made = parts.map((p, i) => ({
      ...clone(x),
      id: ids[i],
      title: p.title,
      files: p.files,
      needs: p.needs || [],
    }));
    units.splice(at, 1, ...made);
    for (const v of units) {
      v.needs = v.needs.flatMap((n) => (n === target ? ids : [n]));
      if (v.after) v.after = v.after.flatMap((n) => (n === target ? ids : [n]));
    }
    for (const p of prs) p.units = p.units.flatMap((n) => (n === target ? ids : [n]));
    notes.push(`${target} is split into ${ids.join(", ")}`);
  }
  return checkCandidate({ units, prs }, notes.filter(Boolean), target);
};
/**
 * The PRs whose units change must not have started their stage; then the live-plan check decides
 */
export const checkCandidate = async (cand, notes, why) => {
  sortPrs(cand.units, cand.prs);
  const was = Object.fromEntries(plan.prs.map((p) => [p.id, p.units.join()]));
  const touched = cand.prs
    .filter((p) => was[p.id] !== p.units.join() && prStarted.has(p.id))
    .map((p) => p.id);
  if (touched.length)
    return {
      problem: `the stage of ${touched.join(", ")} has started, so its units do not change`,
    };
  const v = await checkPlan(cand, why);
  if (!v.ok) return { problem: `the check of the live plan refused it: ${v.errors.join("; ")}` };
  return {
    cand,
    notes,
    warnings: v.warnings.filter((w) => !knownWarnings.has(w)),
    allWarnings: v.warnings,
  };
};
/**
 * A checked change becomes the plan: the derived values are computed again, and the change goes to
 * the decision record (the caller holds oneDecision) and to the end report
 */
export const applyPlan = async (p, t, d) => {
  plan.units = p.cand.units;
  plan.prs = p.cand.prs;
  derive();
  knownWarnings = new Set(p.allWarnings);
  const entry = {
    unit: t.unit,
    choice: d.choice,
    change: p.notes,
    reason: d.reason || "",
    ...(p.warnings.length ? { warnings: p.warnings } : {}),
  };
  report.planChanges.push(entry);
  for (const w of p.warnings) planWarnings.push({ after: `${d.choice} at ${t.unit}`, warning: w });
  const q = { unit: t.unit, question: `Plan change: ${d.choice}` };
  const pd = {
    decision: `${p.notes.join("; ")}${p.warnings.length ? `; warnings of the check: ${p.warnings.join("; ")}` : ""}`,
    basis: d.basis || "",
    citations: d.citations || [],
    measurements: [],
  };
  judged("plan change", t.unit, q.question, pd.decision, pd, await appendLedger(q, pd));
  bump();
};
