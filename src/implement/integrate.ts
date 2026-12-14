// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendLedger, call, copyFor, run, searchText, usageStop } from "#core";
import type { FromSchema } from "#core";

import { checkLoop, nextCheckSeq } from "./checks.ts";
import type { CheckSite, Step } from "./checks.ts";
import { cleanupLanes, cleanStep } from "./cleanup.ts";
import { BASE, DIR, P, UNIT_CHECK_ROUNDS } from "./config.ts";
import { consult } from "./consult.ts";
import { args } from "./input.ts";
import type { Pr, Unit } from "./input.ts";
import {
  ONE_LANE,
  histOf,
  lanes,
  lineOf,
  needClosure,
  plan,
  prevInLane,
  targetOf,
  unitById,
  wtOf,
} from "./plan.ts";
import { readList, readingText } from "./reading.ts";
import { MOVING, errText, guard, recover, recoverUntil, repairStage } from "./recovery.ts";
import { reviewStage } from "./review.ts";
import { unitCommit } from "./runner.ts";
import { GIT_SCHEMA, INTEGRATE_SCHEMA } from "./schemas.ts";
import {
  baseOf,
  bump,
  inLane,
  joined,
  laneState,
  madeLines,
  prStarted,
  recordedHead,
  records,
  report,
  running,
  unitsOf,
  until,
  judged,
} from "./state.ts";

/** The reply of an integrator. */
type IntegrateReply = FromSchema<typeof INTEGRATE_SCHEMA>;

/** What a line needs before its unit starts: a failure to decide, a stop, or nothing. */
export type LineResult =
  | { what: string; at: string; stop?: undefined }
  | { stop: string; what?: undefined; at?: undefined }
  | null;

/** A commit of a line, by its unit. */
interface Picked {
  /** The unit. */
  unit: string;
  /** Its commit. */
  sha?: string;
}

/**
 * The conflicts between two designs that the integration before a unit resolved by keeping the
 * behaviour of the base, for a unit whose line had no commit of its own to review. Its implementer
 * is told.
 */
export const specNotes: Record<string, string> = {};

/** What a join or a rebase recorded before it ran. */
export interface Snap {
  /** The order of the snapshots. */
  seq: number;
  /** The commit of each recorded unit of the lane. */
  shas: Record<string, string | undefined>;
  /** The units each line of the lane held below its own. */
  covered: Record<string, string[]>;
  /** The commit each line of the lane sat on. */
  baseOf: Record<string, string>;
}

/** How a line gets the commits of other lanes that its unit needs. */
type FetchPlan =
  | {
      onto: string;
      holds: string[];
      what: string;
      pr?: number;
      /** The commits of other lanes that go onto the new base, below the commits of the line. */
      pick?: Picked[];
      none?: undefined;
    }
  | { none: string[]; pr?: undefined };

/**
 * The units of other lanes whose commits a line holds below its own, after a rebase onto one of
 * them or onto a PR branch.
 */
export const covered: Record<string, Set<string>> = {};

/**
 * What a join or a rebase recorded, by the unit that started it. A rewind of that unit sets it
 * back.
 */
export const snaps: Record<string, Snap> = {};

/** The count of snapshots, for their order. */
export let snapSeq = 0;

/** The outcome of each PR stage, built or failed, by the index of the PR. */
export const prOutcome: Record<number, string> = {};

/** The PR branch that the next PR is built on. */
export let prevBranch = BASE;

/** The steps that stayed red in the stage of the PR below. */
export let prevRed: Step[] = [];

/** The lanes whose worktrees were removed after their last PR. */
export const cleaned = new Set<string>();

/** The lanes held while the PR chain rebases their commits; no unit of them starts. */
export const held = new Set<string>();
/** The PR whose chain the stage worktree holds the commits of, and the heads kept so far. */
let stagedPr = "";
const kept: Record<string, number> = {};
/** The rewinds that are carried out on a lane, for each lane: the PR chain waits for them. */
export const rewinding: Record<string, number> = {};

/** The lane of the PR stage. */
export let stageLane: string | null = ONE_LANE ? lanes[0] : null;

/**
 * The PR branches form one linear chain, and each is a pointer at the commit of the PR's last unit,
 * made by unit-commit.mjs only after it checked the commits (no cherry-pick copy, no integration
 * worktree). With one lane the PR stage runs in the lane worktree after the last unit of each PR,
 * before the next unit starts; with several lanes it runs in the worktree of the lane of the PR's
 * last commit, after the PR chain.
 */
export let STAGE_WT: string | null = ONE_LANE ? wtOf(lanes[0]) : null;

/** The build directory of the PR stage. */
export let STAGE_TARGET: string | null = ONE_LANE ? targetOf(lanes[0]) : null;

export function integratePrompt(job: string, wt: string, data: string, fb: string) {
  return `Work in the worktree ${wt}. You are the integrator of the implementation round of ${args.version}. The job: ${job}.
${readingText(readList("integrator", fb), fb)}${searchText(DIR)}
${data}
Final reply: the schema.`;
}

/**
 * The covered units of a line, made on first use.
 *
 * @param line - the line
 * @returns the covered units of the line
 */
export function coveredOf(line: string) {
  return (covered[line] = covered[line] || new Set());
}

/**
 * Records the state of a lane before the first join or rebase that a unit starts.
 *
 * @param id - the unit that starts the join or rebase
 * @param lane - its lane
 */
export function snapshot(id: string, lane: string) {
  if (snaps[id]) return;
  const mine = (k: string) => k === lane || k.startsWith(`${lane}+`);
  snaps[id] = {
    seq: ++snapSeq,
    shas: Object.fromEntries(
      unitsOf(lane)
        .filter((v) => records[v.id] && records[v.id].sha)
        .map((v) => [v.id, records[v.id].sha]),
    ),
    covered: Object.fromEntries(
      Object.entries(covered)
        .filter(([k]) => mine(k))
        .map(([k, s]) => [k, [...s]]),
    ),
    baseOf: Object.fromEntries(Object.entries(baseOf).filter(([k]) => mine(k))),
  };
}

/**
 * Sonnet integrates; after a conflict whose two behaviours it could not keep, Opus does the job
 * again before the question goes on. Every resolution goes to the decision record.
 *
 * @param label - the label of the call
 * @param job - the job, in words
 * @param wt - the worktree the integrator works in
 * @param data - what the job works on
 * @param fb - the key of the feedback copy
 * @param lane - the lane of the job
 * @returns the reply of the integrator, or null when it gave none
 */
export async function integrator(
  label: string,
  job: string,
  wt: string,
  data: string,
  fb: string,
  lane: string,
) {
  const opts = {
    label,
    role: "integrator" as const,
    schema: INTEGRATE_SCHEMA,
    reads: readList("integrator", fb),
    scope: fb,
  };
  let g = await call("sonnet", integratePrompt(job, wt, data, fb), opts);
  await guard(label, lane, "Integrate");
  if (g && !g.ok && String(g.unsolved || "").trim()) {
    g = await call(
      "opus",
      `${integratePrompt(job, wt, data, fb)}\nA Sonnet integrator could not finish the integration: ${g.unsolved}`,
      { ...opts, label: `${label} opus` },
    );
    await guard(`${label} opus`, lane, "Integrate");
  }
  if (g && g.ok)
    for (const c of g.specConflicts || []) {
      const q = { unit: fb, question: `Integration (${job}): the designs conflict in ${c.file}` };
      const d = {
        decision: `${c.behaviours} (the review that follows repairs it)`,
        basis: "the resolution of the integrator",
        citations: [],
        measurements: [],
      };
      judged(
        "integration",
        fb,
        q.question,
        d.decision,
        d,
        await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d),
      );
    }
  if (g && g.ok)
    for (const c of g.conflicts || []) {
      const q = { unit: fb, question: `Integration (${job}): a conflict in ${c.file}` };
      const d = {
        decision: `${c.resolution}${c.beyondMarkers ? ` (beyond the conflict markers: ${(c.paths || []).join(", ") || c.file})` : ""}`,
        basis: "the resolution of the integrator",
        citations: [],
        measurements: [],
      };
      judged(
        "integration",
        fb,
        q.question,
        d.decision,
        d,
        await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d),
      );
    }
  return g;
}

/**
 * The new commit of a unit in the reply of an integrator, empty when it has none.
 *
 * @param g - the reply of the integrator
 * @param unit - the unit
 * @returns the new commit
 */
export function newOf(g: IntegrateReply, unit: string) {
  return g.commits.find((c) => c.unit === unit)?.new || "";
}

/**
 * Records the new commits of a line with unit-commit.mjs remap, exactly after the integrator, or
 * read from the log after the checks and a review folded them. A failed remap goes to the recovery
 * role and is checked once more.
 *
 * @param label - the label of the runner
 * @param u - the unit the lane stops at on a failure
 * @param wt - the worktree whose log is read
 * @param input - the input of the remap
 * @returns the error, empty when the commits were recorded, and the commit below them
 */
export async function remap(label: string, u: Unit, wt: string, input: unknown) {
  const withoutNew = (inp: unknown) => {
    const x = inp as { units: { new?: string }[] };
    // an undefined field is left out of the JSON that the tool reads
    return { ...x, units: x.units.map((u) => ({ ...u, new: undefined })) };
  };
  let v = await unitCommit(label, "Integrate", `remap ${wt}`, input);
  let said = "";
  if (!v.ok) {
    const again = await recoverUntil(
      (errors) => ({
        event: "failed unit record check",
        unit: u.id,
        lane: u.lane,
        wt,
        phase: "Integrate",
        design: u.design,
        what: `the record of the new commits (${label}) failed: ${errors.join("; ")}`,
        accepts: `the commits from below to the head are exactly one for each unit, in this order: ${JSON.stringify(input)}.`,
      }),
      // what failed may be a sha that the integrator reported: the commits are read by their trailers
      (_, n) => unitCommit(`${label} ${n}`, "Integrate", `remap ${wt}`, withoutNew(input)),
      v,
    );
    v = again.v;
    said = ` The recovery agent said: ${again.said}`;
  }
  if (!v.ok)
    return {
      error: `the new commits (${label}) could not be recorded, so the lane stops: ${v.errors.join("; ")}.${said}`,
    };
  for (const x of v.units || []) if (records[x.unit]) records[x.unit].sha = x.new;
  return { error: "", below: v.below };
}

/**
 * Runs after a join or a rebase. A resolution beyond the conflict markers is reviewed again, the
 * script's checkLoop runs the unit checks on the new commits through the runner and the heavy-job
 * queue (the integrator runs none), and the commits that a fold rewrote are recorded again.
 *
 * @param u - the unit that started the join or rebase
 * @param tag - "join" or "rebase"
 * @param line - the line of the unit
 * @param below - the commit below the new commits
 * @param picked - the commits that the integrator moved
 * @param g - the reply of the integrator
 * @returns the error, empty when the line goes on
 */
export async function afterIntegration(
  u: Unit,
  tag: "join" | "rebase",
  line: string,
  below: string,
  picked: Picked[],
  g: IntegrateReply,
) {
  const beyond = (g.conflicts || []).filter((c) => c.beyondMarkers);
  const spec = g.specConflicts || [];
  const design = [
    ...new Set([u, ...picked.map((p) => unitById[p.unit])].map((v) => v.design)),
  ].join(", ");
  const site = {
    id: `${u.id}-${tag}`,
    fb: u.id,
    lane: u.lane,
    wt: wtOf(line),
    target: targetOf(line),
    base: below,
    design,
    phase: "Integrate",
  };
  if (beyond.length || spec.length)
    await reviewStage({
      ...site,
      kind: tag,
      first: "sonnet",
      label: site.id,
      diff: `the commits ${below}..HEAD of this worktree after the ${tag}, above all the conflict resolutions beyond the markers: ${JSON.stringify(beyond)}${
        spec.length
          ? `, and the conflicts between two designs, which the integrator resolved by keeping the behaviour of the base so that the other design's behaviour is missing or broken (report each as a finding that the fixer repairs, so that both designs hold): ${JSON.stringify(spec)}`
          : ""
      }`,
      where: `The commits under review are ${below}..HEAD after the ${tag}.`,
    });
  const uc = await checkLoop(
    { ...site, branch: `lane/${args.version}/${line}`, kind: "commit", rounds: UNIT_CHECK_ROUNDS },
    [],
    "fix",
  );
  for (const x of uc.red)
    report.failures.push({
      stage: `${site.id} checks`,
      step: x.step,
      what: x.command,
      note: `the checks of the new commits after the ${tag} stay red`,
    });
  return (
    await remap(`remap ${site.id} read`, u, wtOf(line), {
      below,
      units: picked.map((p) => ({ unit: p.unit, old: records[p.unit].sha })),
    })
  ).error;
}

/**
 * Carries out the join at the first unit without a branch that needs a unit of a fork branch of its
 * lane. The branch commits are cherry-picked into the lane in table order, and the child worktree's
 * build output goes after the join.
 *
 * @param u - the unit that joins
 * @returns what the line needs before the unit starts
 */
export async function joinBranches(u: Unit): Promise<LineResult> {
  const keys = [
    ...new Set(
      u.needs
        .map((n) => unitById[n])
        .filter((v) => v && v.lane === u.lane && v.branch !== undefined)
        .map(lineOf),
    ),
  ].filter((k) => !joined.has(k));
  if (!keys.length) return null;
  const below = recordedHead(u.lane, u.id);
  const picked = plan.units
    .filter((v) => keys.includes(lineOf(v)) && records[v.id] && records[v.id].sha)
    .map((v) => ({ unit: v.id, sha: records[v.id].sha }));
  snapshot(u.id, u.lane);
  if (picked.length) {
    const wt = wtOf(u.lane);
    const g = await integrator(
      `integrate ${u.id} join`,
      "the join of a fork",
      wt,
      `The lane: ${wt} (branch lane/${args.version}/${u.lane}), at ${below}. The fork branches: ${keys.join(", ")}. Their commits, in the order of the units table: ${JSON.stringify(picked)}.`,
      u.id,
      u.lane,
    );
    if (!g || !g.ok)
      return {
        what: `the join of ${keys.join(", ")} into the lane before ${u.id} failed: ${g ? g.unsolved || g.note : "no answer"}`,
        at: below,
      };
    const r = await remap(`remap ${u.id} join`, u, wt, {
      below,
      units: picked.map((p) => ({ unit: p.unit, old: p.sha, new: newOf(g, p.unit) })),
    });
    if (r.error) return { stop: r.error };
    for (const k of keys) joined.add(k);
    const e = await afterIntegration(u, "join", u.lane, below, picked, g);
    if (e) return { stop: e };
  } else for (const k of keys) joined.add(k);
  for (const k of keys) if (madeLines.has(k)) await cleanStep(`${k} join`, null, k, "all");
  return null;
}

/**
 * The index of the PR that holds a unit.
 *
 * @param id - the unit
 * @returns the index of the PR, -1 when no PR holds it
 */
export function prIndexOf(id: string) {
  return plan.prs.findIndex((p) => p.units.includes(id));
}

/**
 * A commit of a PR whose stage started belongs to its PR branch. A rebase onto another lane replays
 * only the commits of the line after it, so the new base must hold it.
 *
 * @param id - the unit
 * @returns whether the stage of its PR started
 */
export function inStartedPr(id: string) {
  return prStarted.has(String(plan.prs[prIndexOf(id)]?.id));
}

/**
 * The commits of a unit's lane that belong to a PR whose stage started.
 *
 * @param u - the unit
 * @returns the ids of those units
 */
export function keptOf(u: Unit) {
  return histOf[u.lane].filter(
    (id) =>
      unitById[id].lane === u.lane &&
      inLane(unitById[id]) &&
      records[id] &&
      records[id].sha &&
      inStartedPr(id),
  );
}

/**
 * The units of other lanes that the line of a unit holds. A fork line that is not made yet starts
 * with what its lane held for the unit that it forks from, so it holds that already: what a unit
 * waits for before its line is made is what it fetches after.
 *
 * @param u - the unit
 * @param line - the line of the unit
 * @returns the units
 */
export function heldBy(u: Unit, line: string) {
  const own = coveredOf(line);
  const base = prevInLane[u.id]?.[0];
  if (line === u.lane || madeLines.has(line) || !base) return own;
  const closure = needClosure(unitById[base]!);
  return new Set([...own, ...[...coveredOf(u.lane)].filter((id) => closure.has(id))]);
}

/**
 * The units of other lanes that a unit needs and its line does not hold yet.
 *
 * @param u - the unit
 * @param line - its line
 * @returns the ids of the missing units
 */
export function missingOf(u: Unit, line: string) {
  return [...needClosure(u)].filter(
    (id) =>
      unitById[id].lane !== u.lane &&
      unitById[id].kind === "commit" &&
      records[id] &&
      records[id].sha &&
      !heldBy(u, line).has(id),
  );
}

/**
 * How a line gets the commits it misses. The line's own commits are rebased onto the needed commit
 * that holds what the line holds already and most of what it misses, and the commits of the other
 * missing units are picked onto that base, below the line's own commits, so the unit does not wait.
 * When no needed commit holds what the line holds already, the line is rebased onto the PR branch
 * that holds them once its stage has run (the unit waits for it before it takes a unit slot);
 * otherwise the decision agent decides. A picked copy is a commit of the line that no record names;
 * the PR chain replays only the recorded commits of a lane onto the tip of the PR below, where the
 * original is, and leaves the copy out.
 *
 * @param u - the unit
 * @param line - its line
 * @returns the commit or PR branch to rebase onto, or the units with no way, or null when
 *   nothing is missing
 */
export function fetchPlan(u: Unit, line: string): FetchPlan | null {
  const miss = missingOf(u, line);
  if (!miss.length) return null;
  const all = [...miss, ...heldBy(u, line), ...keptOf(u)];
  const held = [...heldBy(u, line), ...keptOf(u)];
  const holdsOf = (id: string) => new Set([id, ...needClosure(unitById[id])]);
  const heldOf = (id: string) => miss.filter((x) => holdsOf(id).has(x)).length;
  // the base holds what the line holds already, or the line would lose it; of those it holds the
  // most of what is missing
  let y: string | undefined;
  for (const id of miss)
    if (held.every((x) => holdsOf(id).has(x)) && (y === undefined || heldOf(id) > heldOf(y)))
      y = id;
  if (y !== undefined) {
    const h = holdsOf(y);
    // the others, a unit after the units it needs
    const pick = miss
      .filter((x) => !h.has(x))
      .sort((a, b) => needClosure(unitById[a]).size - needClosure(unitById[b]).size)
      .map((unit) => ({ unit, sha: records[unit].sha }));
    return {
      onto: String(records[y].sha),
      holds: [...h, ...pick.map((p) => p.unit)],
      what: `the commit of ${y}`,
      ...(pick.length ? { pick } : {}),
    };
  }
  const p = Math.max(...all.map(prIndexOf));
  const own = prIndexOf(u.id) < 0 ? Infinity : prIndexOf(u.id);
  if (p >= 0 && p < own)
    return {
      pr: p,
      onto: plan.prs[p].branch,
      holds: plan.prs.slice(0, p + 1).flatMap((x) => x.units),
      what: `the PR branch ${plan.prs[p].branch}`,
    };
  return { none: miss };
}

/**
 * Whether a unit waits for a PR stage that has not run yet.
 *
 * @param u - the unit
 * @returns whether it waits
 */
export function waitsForPr(u: Unit) {
  const f = fetchPlan(u, lineOf(u));
  return !!f && f.pr !== undefined && !prOutcome[f.pr];
}

/**
 * Brings the commits of other lanes that a unit needs into its line.
 *
 * @param u - the unit
 * @param line - the line of the unit
 * @returns what the line needs before the unit starts
 */
export async function fetchLine(u: Unit, line: string): Promise<LineResult> {
  const f = fetchPlan(u, line);
  if (!f) return null;
  const head = recordedHead(u.lane, u.id);
  if (f.none || (f.pr !== undefined && prOutcome[f.pr] === "failed"))
    return {
      what: `${u.id} needs ${missingOf(u, line).join(", ")} of other lanes, and ${f.none ? "no commit of them holds what the line holds already" : `the PR ${plan.prs[Number(f.pr)].id} that would hold them was not built`}`,
      at: head,
    };
  const ids =
    u.branch === undefined
      ? histOf[u.lane].filter((id) => inLane(unitById[id]))
      : plan.units.filter((v) => lineOf(v) === line).map((v) => v.id);
  const own = ids
    .filter(
      (id) => records[id] && records[id].sha && unitById[id].lane === u.lane && !inStartedPr(id),
    )
    .map((id) => ({ unit: id, sha: records[id].sha }));
  snapshot(u.id, u.lane);
  const wt = wtOf(line);
  const from = own.length ? `${own[0].sha}^` : head;
  const pickText = f.pick
    ? `Pick these commits of other lanes onto the new base first, in this order, and put the commits of the line on the last of them; report each picked commit with its unit and its new sha: ${JSON.stringify(f.pick)}. `
    : "";
  const g = await integrator(
    `integrate ${u.id} rebase`,
    "a dependency on another lane",
    wt,
    `The line: ${wt} (branch lane/${args.version}/${line}). The new base: ${f.what}, ${f.onto}. The old base: ${from}. ${pickText}The commits of the line that are already there, in their order: ${JSON.stringify(own)}.`,
    u.id,
    u.lane,
  );
  if (!g || !g.ok)
    return {
      what: `the rebase of ${line} onto ${f.what} before ${u.id} failed: ${g ? g.unsolved || g.note : "no answer"}`,
      at: head,
    };
  const top = f.pick ? newOf(g, f.pick[f.pick.length - 1].unit) : f.onto;
  if (!top)
    return {
      what: `the integrator gave no new commit for ${f.pick?.[f.pick.length - 1]?.unit} that it picked below ${u.id}`,
      at: head,
    };
  const r = await remap(`remap ${u.id} rebase`, u, wt, {
    below: top,
    units: own.map((p) => ({ unit: p.unit, old: p.sha, new: newOf(g, p.unit) })),
  });
  if (r.error) return { stop: r.error };
  baseOf[line] = r.below || top;
  for (const id of f.holds) coveredOf(line).add(id);
  if (own.length) {
    const e = await afterIntegration(u, "rebase", line, baseOf[line], own, g);
    if (e) return { stop: e };
  } else if (g.specConflicts?.length) specNotes[u.id] = JSON.stringify(g.specConflicts);
  return null;
}

/**
 * The worktree, the build directory and the lane of the PR stage, which the start sets with one
 * lane and chainPr with several.
 *
 * @returns the worktree, the build directory and the lane
 */
export function stageOf() {
  if (STAGE_WT === null || STAGE_TARGET === null || stageLane === null)
    throw new Error("stop: no stage worktree");
  return { wt: STAGE_WT, target: STAGE_TARGET, lane: stageLane };
}

/**
 * Builds the PR chain before the stage of a PR with several lanes. Its lanes are held (no unit of
 * them starts, the running ones finish), and the integrator rebases the PR's commits, lane segment
 * by lane segment, onto the final tip of the PR below, each lane branch moving with its later
 * commits; the new shas are recorded with remap. The stage runs in the worktree of the last
 * segment, detached at the tip of the PR, so that its folds move no lane branch; the next PR chain
 * rebases the later commits again.
 *
 * @param pr - the PR
 * @param segs - the lane segments of the PR, in the order of the chain
 * @returns the error, empty when the chain was built, and the conflicts
 */
export async function chainPr(pr: Pr, segs: { lane: string; ids: string[] }[]) {
  const ls = segs.map((s) => s.lane);
  for (const l of ls) held.add(l);
  bump();
  await until(
    () =>
      !plan.units.some((v) => ls.includes(v.lane) && running.has(v.id)) &&
      !ls.some((l) => rewinding[l]),
  );
  const last = ls[ls.length - 1];
  const moved = segs.map((s) => {
    const h = histOf[s.lane].filter((id) => inLane(unitById[id]) && records[id] && records[id].sha);
    return {
      lane: s.lane,
      worktree: wtOf(s.lane),
      branch: `lane/${args.version}/${s.lane}`,
      commits: h.slice(h.indexOf(s.ids[0])).map((id) => ({ unit: id, sha: records[id].sha })),
      last: s.ids[s.ids.length - 1],
    };
  });
  const reply: { last?: Awaited<ReturnType<typeof integrator>> } = {};
  const chain = async () => {
    const g = await integrator(
      `integrate ${pr.id}`,
      "the PR chain",
      wtOf(last),
      `The PR ${pr.id}, onto the final tip of the PR below, ${prevBranch}. Its lane segments in order (each with the lane, its worktree, its branch, the commits from the segment on, and the last unit of the segment): ${JSON.stringify(moved)}. Leave the worktree ${wtOf(last)} detached at the new commit of ${moved[moved.length - 1].last}.`,
      pr.id,
      last,
    );
    reply.last = g;
    return { ok: !!g?.ok, errors: g?.ok ? [] : [g ? g.unsolved || g.note : "no answer"] };
  };
  let built = await chain();
  if (!built.ok)
    built = await repairStage(
      (errors) => ({
        event: "pr chain failed",
        unit: pr.id,
        lane: last,
        wt: wtOf(last),
        phase: "Integrate",
        what: `the PR chain of ${pr.id} onto ${prevBranch} failed: ${errors.join("; ")}`,
        accepts: `the integrator gets the same job again, so each of these lane branches is back at its commits with a clean worktree and no rebase or cherry-pick in progress, and what made the job fail is out of the way: ${JSON.stringify(moved)}.`,
      }),
      chain,
      built,
    );
  const g = reply.last;
  if (!built.ok || !g)
    return {
      error: `the PR chain of ${pr.id} onto ${prevBranch} failed: ${built.errors.join("; ")}`,
    };
  let below = prevBranch;
  for (const [i, m] of moved.entries()) {
    const r = await remap(`remap ${pr.id} ${m.lane}`, unitById[m.last], m.worktree, {
      below,
      head: m.branch,
      units: m.commits.map((c) => ({ unit: c.unit, old: c.sha, new: newOf(g, c.unit) })),
    });
    if (r.error) return { error: r.error };
    below = String(records[m.last].sha);
    // the lane holds the PRs below and the segments before its own; a later unit fetches what else
    // it needs again
    covered[m.lane] = new Set([
      ...plan.prs.slice(0, plan.prs.indexOf(pr)).flatMap((p) => p.units),
      ...segs.slice(0, i).flatMap((s) => s.ids),
    ]);
  }
  for (const l of ls) if (l !== last) held.delete(l);
  bump();
  stageLane = last;
  STAGE_WT = wtOf(last);
  STAGE_TARGET = targetOf(last);
  return { error: "", conflicts: g.conflicts || [], specConflicts: g.specConflicts || [] };
}

/**
 * Takes a PR of an earlier run as built: its branch is the base of the PR above it. What the lanes
 * hold is the input's `covered`, which is read from git; an input without it takes every lane to
 * hold the PRs up to this one.
 *
 * @param pr - the PR
 * @param index - the index of the PR in the plan
 * @param commits - the commits of its branch, by unit
 */
export function adoptPr(
  pr: Pr,
  index: number,
  commits: { unit: string; sha: string; message: string }[],
) {
  prStarted.add(pr.id);
  const upTo = plan.prs.slice(0, index + 1).flatMap((p) => p.units);
  if (!args.covered) for (const l of lanes) covered[l] = new Set(upTo);
  prevBranch = pr.branch;
  prevRed = [];
  prOutcome[index] = "built";
  report.prs.push({
    pr: pr.id,
    branch: pr.branch,
    integrated: true,
    commits,
    conflicts: [],
    redSteps: [],
    opusHeavyFindings: [],
  });
}

/**
 * Builds one PR, again after an error when the recovery role finds that the work can go on. A PR
 * that fails for good leaves the stage worktree on its lane branch.
 *
 * @param pr - the PR
 * @param index - the index of the PR in the plan
 * @returns whether the PR was built
 * @throws the error of the stage when it cannot go on
 */
export async function sureIntegrate(pr: Pr, index: number) {
  try {
    const ok = await tryIntegrate(pr, index);
    if (ok !== true) await leaveStage(pr, "the PR stage failed");
    return ok;
  } catch (e) {
    if (!usageStop() && !errText(e).startsWith("refused:"))
      await leaveStage(pr, `the PR stage ended with: ${errText(e)}`);
    throw e;
  }
}

/**
 * With several lanes, the stage worktree of a PR that failed for good is detached at the head of
 * the stage: its head is kept in a reference and the worktree goes back to its lane branch, so that
 * the later units of the lane commit on the branch.
 *
 * @param pr - the PR
 * @param why - why the stage ends
 */
async function leaveStage(pr: Pr, why: string) {
  if (ONE_LANE || stagedPr !== pr.id) return;
  stagedPr = "";
  await keepStage(pr, `${why}; the stage worktree goes back to its lane`);
  await backToLane(pr);
}

/**
 * Keeps the head of the stage worktree in a reference, since the folds of the stage exist only
 * there, and says so in the report.
 *
 * @param pr - the PR
 * @param what - what happens to the stage
 */
async function keepStage(pr: Pr, what: string) {
  const name = `refs/rounds/${args.version}/stage/${pr.id}-${(kept[pr.id] = (kept[pr.id] || 0) + 1)}`;
  const k = await run(
    "haiku",
    `Work in the worktree ${STAGE_WT}. Run git update-ref ${name} HEAD and return ok true when it exits 0, otherwise ok false with its output as "note".`,
    { label: `keep ${pr.id} stage`, role: "runner", phase: "Integrate", schema: GIT_SCHEMA },
  );
  report.failures.push({
    stage: pr.id,
    what,
    choice: "recovery",
    reason: k?.ok
      ? `the head of the stage, with its folds, is kept as ${name}`
      : `the head of the stage could not be kept: ${k ? k.note : "no answer"}`,
  });
}

/**
 * Puts the stage worktree back on its lane branch. Edits that the stage left are not carried into
 * the lane: a worktree that is not clean goes to the recovery role first.
 *
 * @param pr - the PR
 */
async function backToLane(pr: Pr) {
  const stage = stageOf();
  const branch = `lane/${args.version}/${stage.lane}`;
  const back = async (tag: string) => {
    const b = await run(
      "haiku",
      `Work in the worktree ${stage.wt}. Run git status --porcelain: when it prints anything, change nothing and return ok false with its output as "note". Otherwise run git switch ${branch} and return ok true when it exits 0, otherwise ok false with its output as "note".`,
      { label: `head ${pr.id} back${tag}`, role: "runner", phase: "Integrate", schema: GIT_SCHEMA },
    );
    return { ok: !!b?.ok, errors: b?.ok ? [] : [b ? b.note : "no answer"] };
  };
  let b = await back("");
  if (!b.ok)
    b = await repairStage(
      (errors) => ({
        event: "stage worktree not moved",
        unit: pr.id,
        lane: stage.lane,
        wt: stage.wt,
        phase: "Integrate",
        what: `the worktree did not go back to its lane branch: ${errors.join("; ")}. Save edits that the stage left under ${DIR}/rescued/ before you take them out`,
        accepts: `git status --porcelain prints nothing, and git switch ${branch} succeeds in this worktree.`,
      }),
      (again) => back(` ${again}`),
      b,
    );
  if (!b.ok)
    report.unresolved.push({
      stage: pr.id,
      id: "(stage worktree)",
      content: "",
      reason: `${stage.wt} did not go back to its lane branch: ${b.errors.join("; ")}`,
    });
}

/**
 * Builds one PR, and builds it again when an error ended its stage and the recovery role finds
 * that the work can go on.
 *
 * @param pr - the PR
 * @param index - the index of the PR in the plan
 * @returns whether the PR was built
 * @throws the error of the stage when it cannot go on
 */
async function tryIntegrate(pr: Pr, index: number) {
  try {
    return await integrate(pr, index);
  } catch (e) {
    const msg = errText(e);
    if (usageStop() || msg.startsWith("refused:")) throw e;
    // the chain of this PR may not have set the stage yet: its worktree is the last segment's
    const lane = lanes.filter((l) => histOf[l].some((id) => pr.units.includes(id))).at(-1)!;
    const asked = {
      event: "pr stage error",
      unit: pr.id,
      lane,
      wt: wtOf(lane),
      phase: "Integrate",
      what: `the PR stage of ${pr.id} ended with: ${msg}. The script runs the stage again when you answer ok true. The lane would stop otherwise`,
    };
    let r = await recover(asked);
    if (r && !r.ok) r = await recover(asked);
    if (!r?.ok) throw e;
    // with several lanes a new chain moves the stage worktree back to the commits of the lanes, and
    // the folds of the stage exist only on its head: a reference keeps them
    if (!ONE_LANE && stagedPr === pr.id)
      await keepStage(pr, `the PR stage of ${pr.id} is built again by a new chain (${msg})`);
    return integrate(pr, index);
  }
}

/**
 * Builds one PR: its chain with several lanes, the checks and reviews of its stage, and its branch.
 *
 * @param pr - the PR
 * @param index - the index of the PR in the plan
 * @returns whether the PR was built
 */
export async function integrate(pr: Pr, index: number) {
  prStarted.add(pr.id);
  // the commits of the PR in the order of the chain, lane segment by lane segment, the lanes in the
  // order of the plan, each in the order of the commits of its lane after the joins
  const segs = lanes
    .map((l) => ({
      lane: l,
      ids: histOf[l].filter((id) => pr.units.includes(id) && records[id] && records[id].sha),
    }))
    .filter((s) => s.ids.length);
  const units = segs.flatMap((s) => s.ids.map((id) => records[id]));
  const missing = pr.units.filter(
    (id) =>
      unitById[id].kind === "commit" && !(records[id] && (records[id].sha || records[id].skipped)),
  );
  if (missing.length)
    report.failedUnits.push({
      unit: `${pr.id}`,
      reason: `units without a commit: ${missing.join(", ")}`,
    });
  if (!units.length) {
    report.prs.push({
      pr: pr.id,
      branch: pr.branch,
      integrated: false,
      note: "no unit of the PR has a commit",
    });
    return "empty";
  }
  await copyFor(pr.id, "Integrate");
  const design = [...new Set(pr.units.map((id) => unitById[id].design))].join(", ");
  let conflicts: IntegrateReply["conflicts"] = [];
  let spec: NonNullable<IntegrateReply["specConflicts"]> = [];
  if (!ONE_LANE) {
    const r = await chainPr(pr, segs);
    if (r.error) {
      // skip leaves this PR out and builds the next one on the PR below; stop ends the chain of PRs
      const c = await consult({
        unit: pr.id,
        fb: pr.id,
        wt: wtOf(segs[segs.length - 1].lane),
        base: prevBranch,
        design,
        what: r.error,
        evidence: "",
        choices: ["skip", "stop"],
        skipMeans: "this PR is not built, and the next PR is built on the PR below",
      });
      report.prs.push({
        pr: pr.id,
        branch: pr.branch,
        integrated: false,
        note: `${r.error}; ${c.choice === "skip" ? "skipped" : "stopped"} by the decision agent: ${c.reason}`,
      });
      return c.choice === "skip" ? "skipped" : false;
    }
    conflicts = r.conflicts || [];
    spec = r.specConflicts || [];
    stagedPr = pr.id;
  }
  // the commits of the PR end at the head of the stage worktree, and the branch points at
  // its last commit
  const lastRec = units[units.length - 1];
  const asked = () =>
    units.map((r) => ({
      unit: r.unit,
      old: r.sha,
      subject: r.subject || unitById[r.unit].title,
    }));
  // a failed check goes to the recovery role, after which the branch is the head of the stage
  const point = async (when: "before" | "after") => {
    const at = (tag: string, again: boolean) =>
      unitCommit(`point ${pr.id} ${when}${tag}`, "Integrate", `point ${STAGE_WT} ${pr.branch}`, {
        sha: when === "before" && !again ? lastRec.sha : "HEAD",
        below: prevBranch,
        atHead: true,
        folded: again || when === "after",
        branches: MOVING,
        units: asked(),
        standardsPaths: P.standardsCommitPaths,
      });
    const first = await at("", false);
    if (first.ok) return first;
    return repairStage(
      (errors) => ({
        event: "pr branch check",
        unit: pr.id,
        lane: stageOf().lane,
        wt: stageOf().wt,
        phase: "Integrate",
        what: `${pr.branch} could not be set ${when} the stage of ${pr.id}: ${errors.join("; ")}`,
        accepts: `the commits ${prevBranch}..HEAD of this worktree are exactly one for each of these units in this order, each with its Round-Unit trailer or its subject: ${JSON.stringify(asked())}. The script then points ${pr.branch} at HEAD.`,
      }),
      (again) => at(` ${again}`, true),
      first,
    );
  };
  const p0 = await point("before");
  if (!p0.ok) {
    report.prs.push({
      pr: pr.id,
      branch: pr.branch,
      integrated: false,
      note: `the branch ${pr.branch} was not made: ${p0.errors.join("; ")}`,
    });
    return false;
  }
  // a check that passed after a recovery may have found the commits written again
  if (ONE_LANE) for (const x of p0.units || []) if (records[x.unit]) records[x.unit].sha = x.new;
  const g = {
    ok: true,
    conflicts,
    commits: units.map((r) => ({
      unit: r.unit,
      sha: r.sha,
      message: r.subject || unitById[r.unit].title,
    })),
  };
  const below = prevRed;
  const stage = stageOf();
  const site: CheckSite = {
    id: pr.id,
    branch: pr.branch,
    wt: stage.wt,
    target: stage.target,
    base: prevBranch,
    kind: "pr",
    phase: "Integrate",
    fb: pr.id,
    lane: stage.lane,
  };
  const first = await checkLoop(site, below, "fix");
  prevRed = first.red;
  const opus = await reviewStage({
    kind: "pr",
    fb: pr.id,
    lane: site.lane,
    first: "opus",
    label: `${pr.id}`,
    phase: "Integrate",
    wt: stage.wt,
    target: stage.target,
    base: prevBranch,
    diff: `the PR ${pr.id}: the commits ${prevBranch}..HEAD of this worktree (git diff ${prevBranch}..HEAD; ${pr.branch} points at its head)${
      spec.length
        ? `. The integrator of the PR chain resolved conflicts between two designs by keeping the behaviour of the base, so that the other design's behaviour is missing or broken; report each as a finding that the fixer repairs, so that both designs hold: ${JSON.stringify(spec)}`
        : ""
    }`,
    where: `The PR under review is ${pr.id}: the commits ${prevBranch}..HEAD, checked out in this worktree. Its head is the last commit of the PR; the branch ${pr.branch} is moved to it after the review.`,
    design,
    known: first.diagnosed.length ? first.diagnosed : first.red.length ? first.red : null,
    checkAfter: async () =>
      (await checkLoop({ ...site, id: `${pr.id}-o${nextCheckSeq()}` }, below, "diagnose"))
        .diagnosed,
  });
  let after = first;
  if (first.red.length || opus.passes > 0)
    after = await checkLoop({ ...site, id: `${pr.id}-after-opus` }, below, "fix");
  prevRed = after.red;
  // the folds of the stage rewrote the commits of the PR: the branch moves to the head,
  // checked again
  const p = await point("after");
  if (!p.ok) {
    report.prs.push({
      pr: pr.id,
      branch: pr.branch,
      integrated: false,
      note: `${pr.branch} could not be moved to the head after the PR stage: ${p.errors.join("; ")}`,
    });
    return false;
  }
  if (ONE_LANE) records[lastRec.unit].sha = p.sha;
  g.commits[g.commits.length - 1].sha = p.sha;
  // the folds of the stage rewrote the commits, and may have reworded them. With one lane the lane
  // holds the new commits; with several it keeps the old ones until the next chain
  for (const x of p.units || []) {
    if (ONE_LANE && records[x.unit]) records[x.unit].sha = x.new;
    const c = g.commits.find((y) => y.unit === x.unit);
    if (c) Object.assign(c, { sha: x.new, message: x.subject || c.message });
  }
  // with several lanes the stage worktree goes back to its lane branch, whose later commits the
  // next PR chain rebases
  if (!ONE_LANE) await backToLane(pr);
  // lanes whose units are all integrated are not needed any more, except the one of the stage. They
  // go once the stage is built: an error before that runs the stage again, which needs them.
  const idx = index;
  const doneLanes = lanes.filter(
    (l) =>
      !ONE_LANE &&
      l !== stageLane &&
      !cleaned.has(l) &&
      laneState[l] === "ended" &&
      unitsOf(l).every((u) => records[u.id]) &&
      !plan.units.some(
        (v) => !records[v.id] && [...needClosure(v)].some((id) => unitById[id].lane === l),
      ) &&
      unitsOf(l)
        .filter((u) => u.kind === "commit")
        .every((u) => plan.prs.findIndex((p) => p.units.includes(u.id)) <= idx),
  );
  if (doneLanes.length) {
    for (const l of doneLanes) cleaned.add(l);
    await cleanupLanes(
      doneLanes,
      pr.branch,
      false,
      new Set(plan.prs.slice(0, idx + 1).flatMap((p) => p.units)),
    );
  }
  prevBranch = pr.branch;
  report.prs.push({
    pr: pr.id,
    branch: pr.branch,
    integrated: true,
    conflicts: g.conflicts,
    ...(spec.length ? { specConflicts: spec } : {}),
    commits: g.commits,
    redSteps: after.red,
    opusHeavyFindings: opus.heavyFirst,
  });
  return true;
}
