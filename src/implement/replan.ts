// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { UNITS_TOOL_SCHEMA, appendLedger, oneFile, runTool } from "#core";

import { DIR, REPO, TOOLS } from "./config.ts";
import type { Pr, Unit } from "./input.ts";
import { args } from "./input.ts";
import {
  clone,
  closureAll,
  dependentsOf,
  deferIn,
  derive,
  lanes,
  lineOf,
  needIn,
  plan,
  PLAN_RUN,
  planWarnings,
  prOf,
  sortPrs,
  unitById,
} from "./plan.ts";
import {
  bump,
  judged,
  laneState,
  prStarted,
  records,
  report,
  running,
  slug,
  unitsOf,
} from "./state.ts";

/** A plan as units.json holds it. */
export interface Candidate {
  /** The units in order. */
  units: Unit[];
  /** The PRs in order. */
  prs: Pr[];
}

/** The range of a lane that a rewind does again. */
export interface Rewind {
  /** The unit to go back to. */
  target: string;
  /** The units of the range. */
  range: string[];
  /** The lane of the range. */
  lane: string;
}

/** A plan change the checks refused. */
type Refused = { problem: string; rewind?: undefined; cand?: undefined; placed?: string[] };

/** A rewind whose range holds. */
type RewindPlan = { rewind: Rewind; problem?: string; cand?: undefined; placed?: string[] };

/** A plan change the live-plan check passed. */
export type Checked = {
  /** The new plan. */
  cand: Candidate;
  /** What changes, one line each. */
  notes: string[];
  /** The warnings of the check that are new. */
  warnings: string[];
  /** Every warning of the check. */
  allWarnings: string[];
  /** The dependents of a skip that were deferred behind a unit. */
  placed?: string[];
  problem?: string;
  rewind?: undefined;
};

/** The outcome of a plan change. */
export type PlanResult = Refused | RewindPlan | Checked;

/** An answer that asks for a plan change. */
export interface PlanAnswer {
  /** The change. */
  choice: string;
  /** The unit that changes. */
  target?: string;
  /** For defer, the unit it goes behind. */
  after?: string;
  /** For need, the units that go into the needs of the target. */
  addNeeds?: string[];
  /** For move, the lane it moves to. */
  lane?: string;
  /** For move, the PR it moves to. */
  pr?: string;
  /** For split, the parts in order. */
  parts?: { title: string; files: string[]; needs?: string[] }[];
  /** Why. */
  reason?: string;
  /** What the change rests on. */
  basis?: string;
  /** The quoted passages of the basis. */
  citations?: { file: string; line?: number; quote: string }[];
}

/** Where a plan change is asked, with the unit of the ticket, the unit it runs and its lane. */
export interface Ticket {
  /** The unit of the ticket. */
  unit: string;
  /** The unit whose edits are saved first, when it runs. */
  own?: string | null;
  /** The lane of the ticket. */
  lane?: string;
}

/** The warnings of the last live plan, so a check reports only new ones. */
export let knownWarnings = new Set<string>();

/** The count of the plan checks. */
export let planSeq = 0;

/**
 * The table of the live plan, as check-units.mjs reads it.
 *
 * @param p - the candidate plan
 * @returns the content of the file
 */
export function planFile(p: Candidate) {
  return {
    ...Object.fromEntries(
      Object.entries(args).filter(([k]) => !["rules", "units", "prs", "done"].includes(k)),
    ),
    prs: p.prs,
    units: p.units,
  };
}

/**
 * A runner writes the candidate and runs check-units.mjs on it; only a candidate without errors
 * becomes units.run.json. The file is for the report and for a later run; this run never reads it
 * back.
 *
 * @param cand - the candidate plan
 * @param why - what the change is for, in the label
 * @returns the errors and warnings of the check
 */
export async function checkPlan(cand: Candidate, why: string) {
  const next = `${DIR}/units.run.next.json`;
  const v = await oneFile(() =>
    runTool(
      `plan ${++planSeq} ${slug(why)}`,
      `cat > ${next} <<'PLAN_JSON'
${JSON.stringify(planFile(cand))}
PLAN_JSON
node ${TOOLS}/check-units.mjs ${next} ${REPO}; rc=$?; if [ $rc = 0 ]; then mv ${next} ${PLAN_RUN}; else rm -f ${next}; fi`,
      UNITS_TOOL_SCHEMA,
      "Decide",
    ),
  );
  if (!v)
    return { ok: false, errors: ["the runner of the plan check gave no answer"], warnings: [] };
  return { ok: v.ok, errors: v.errors, warnings: v.warnings || [] };
}

/**
 * Builds the candidate plan of a plan choice and checks it.
 *
 * @param d - the answer of the decision agent
 * @param t - the ticket
 * @returns the problem, or the checked change
 */
export async function planCandidate(d: PlanAnswer, t: Ticket): Promise<PlanResult> {
  const target = String(d.target || "").trim() || t.unit;
  const x = unitById[target];
  if (!x) return { problem: `${target} is not a unit of the plan` };
  if (d.choice === "rewind") {
    if (x.lane !== t.lane) return { problem: `${target} is not a unit of the lane ${t.lane}` };
    const ids = unitsOf(x.lane).map((v) => v.id);
    if (t.own && ids.indexOf(target) > ids.indexOf(t.own))
      return { problem: `${target} comes after ${t.own} in its lane` };
    // the fork branches of the lane go with the range, so a branch with a unit in it, or whose join
    // is in it, is done again
    const cut = ids.slice(ids.indexOf(target));
    const joins = (j: string, v: Unit) =>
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
  const notes: string[] = [];
  if (d.choice === "defer") {
    const behind = String(d.after || "").trim();
    if (!unitById[behind] || behind === target)
      return { problem: `defer names no other unit of the plan to go behind (after: "${behind}")` };
    notes.push(`${target} goes behind ${behind}`, deferIn(units, prs, target, behind));
  }
  if (d.choice === "need") {
    const adds = [...new Set((d.addNeeds || []).map((n) => String(n).trim()).filter(Boolean))];
    if (!adds.length)
      return { problem: "need names no unit to add to the needs (addNeeds is empty)" };
    const unknown = adds.filter((n) => !unitById[n]);
    if (unknown.length)
      return { problem: `need names units that are not in the plan: ${unknown.join(", ")}` };
    if (adds.includes(target)) return { problem: `${target} cannot need itself` };
    const have = adds.filter((n) => x.needs.includes(n));
    if (have.length === adds.length)
      return { problem: `${target} needs ${have.join(", ")} already` };
    const cyc = adds.filter((n) => dependentsOf(target).some((d) => d.unit === n));
    if (cyc.length)
      return { problem: `${cyc.join(", ")} depend on ${target}, so ${target} cannot need them` };
    notes.push(
      `${target} needs ${adds.join(", ")} (its lane is rebased onto their commits)`,
      needIn(units, prs, target, adds),
    );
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
      prs.find((p) => p.id === pr)?.units.push(target);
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
}

/**
 * Checks a candidate plan. The PRs whose units change must not have started their stage, and then
 * the live-plan check decides.
 *
 * @param cand - the candidate plan
 * @param notes - what the change does, for the record
 * @param why - what the change is for, in the label
 * @returns the problem, or the checked change
 */
export async function checkCandidate(
  cand: Candidate,
  notes: string[],
  why: string,
): Promise<PlanResult> {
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
}

/**
 * Makes a checked change the plan. The derived values are computed again, and the change goes to
 * the decision record and to the end report. The caller is a consultation, which runs alone.
 *
 * @param p - the checked change
 * @param t - the ticket
 * @param d - the answer of the decision agent
 */
export async function applyPlan(p: Checked, t: Ticket, d: PlanAnswer) {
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
  judged(
    "plan change",
    t.unit,
    q.question,
    pd.decision,
    pd,
    await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, pd),
  );
  bump();
}
