// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { copyFor, limit, usageStop, runStep } from "#core";

import { cleanStep } from "./cleanup.ts";
import { BASE, DIR, MAX_LANES, MAX_UNITS, REPO, ROOT, FLOW, TOOL } from "./config.ts";
import type { Consulted } from "./consult.ts";
import { args } from "./input.ts";
import type { Unit } from "./input.ts";
import {
  adoptPr,
  covered,
  coveredOf,
  held,
  rewinding,
  sureIntegrate,
  prIndexOf,
  snaps,
  waitsForPr,
} from "./integrate.ts";
import { lastChance } from "./line.ts";
import {
  ONE_LANE,
  histOf,
  lanes,
  lineOf,
  needClosure,
  plan,
  planWarnings,
  prAt,
  prevInLane,
  unitById,
  wtOf,
} from "./plan.ts";
import { errText, nextSaveSeq, recover, recoverUntil, repairStage, rewindOf } from "./recovery.ts";
import { GIT_SCHEMA } from "./schemas.ts";
import {
  baseOf,
  bump,
  changed,
  inLane,
  joined,
  laneIdle,
  laneState,
  madeLines,
  prStarted,
  records,
  report,
  runBase,
  running,
  setDone,
  taken,
  unitsOf,
  until,
  rewound,
  slug,
} from "./state.ts";
import { batchOf, runUnit } from "./unit.ts";

/** A rewind that was refused, for the end report. */
export interface RefusedRewind {
  /** The lane. */
  lane: string;
  /** The unit that asked. */
  unit: string;
  /** The unit to go back to. */
  target: string;
  /** The range. */
  range: string[];
  /** Why it was refused. */
  reason: string;
  /** The reason of the decision. */
  decision: string;
}
/** The run of one lane, shared by its lines. */
interface LaneRun {
  /** The unit at which the lane stopped. */
  broken: string | null;
  /** The lines that wait for their next unit. */
  idle: Set<string>;
  /** The lines of the lane. */
  lines: string[];
}

/**
 * The rewinds of each range. A range is rewound at most twice, and a third rewind of it is refused,
 * its lane stops and the case goes to the end report.
 */
export const rewinds: Record<string, number> = {};
/** The rewinds that were refused, for the end report. */
export const refusedRewinds: RefusedRewind[] = [];
/**
 * A unit takes a unit slot only after its needs, its after and the unit before it on its line are
 * done, so a waiting unit holds no slot. The lines of a lane (the lane worktree, and a child
 * worktree for each fork branch) run beside each other, each taking its units in the order of the
 * live plan.
 */
export const unitSlot = limit(MAX_UNITS);
/** The runs of the started lanes. */
export const laneRuns: Promise<void>[] = [];

/**
 * The worktree of a lane is made when the lane starts (the lane queue), the child worktree of a
 * fork branch when the branch starts, at the head of its lane.
 *
 * @param lane - the lane or line
 * @param base - the commit the worktree starts at
 * @param again - the word that a second try puts after the name
 * @returns the reply of the runner, or null when it gave none
 */
export function makeWorktree(lane: string, base = BASE, again = "") {
  return runStep(
    `worktree ${lane}${again}`,
    "worktree",
    {
      repo: REPO,
      wt: wtOf(lane),
      branch: `lane/${args.version}/${lane}`,
      command: [
        "bash",
        `${FLOW}/mkwt.sh`,
        REPO,
        ROOT,
        TOOL.worktreeSetup,
        args.version,
        lane,
        base,
      ],
    },
    { schema: GIT_SCHEMA, phase: "Setup", exec: true },
  );
}
/**
 * Makes a worktree, a second time when it fails, and then with the recovery role clearing what is in the way.
 *
 * @param lane - the lane
 * @param line - the lane or line the worktree is for
 * @param base - the commit the worktree starts at
 * @returns the reply of the last try
 */
export async function sureWorktree(lane: string, line: string, base = BASE) {
  const make = async (again = "") => {
    const w = await makeWorktree(line, base, again);
    return { ok: !!w?.ok, errors: w?.ok ? [] : [w?.note || "no answer"] };
  };
  const first = await make();
  if (first.ok) return first;
  // the tool takes back what a failed setup left, so a second try starts clean: a network that failed may be back
  const second = await make(" again");
  if (second.ok) return second;
  // a lane has no feedback copy of its own: the first unit of the line stands for it
  const unit = unitsOf(lane).find((x) => lineOf(x) === line)?.id ?? line;
  await copyFor(unit, "Setup");
  // the agent works in the run directory: the checkout of the owner is only named, for git -C
  return repairStage(
    (errors) => ({
      event: "worktree not made",
      unit,
      lane,
      wt: ROOT,
      phase: "Setup",
      what: `the worktree ${wtOf(line)} of the branch lane/${args.version}/${line} at ${base} could not be made: ${errors.join("; ")}. The repository is ${REPO}: run git there as git -C ${REPO} worktree ..., and change nothing in its checkout (its files, its HEAD, its branches). Remove what is in the way`,
      accepts: `the script makes the worktree and the branch again, so neither may be in the way (a worktree of that branch at that path is taken as it is).`,
    }),
    make,
    second,
  );
}
/**
 * The next unit of a lane that no lane loop has taken up.
 *
 * @param lane - the lane
 * @returns the unit, or undefined when every unit is taken
 */
export function nextUnit(lane: string) {
  return unitsOf(lane).find((x) => !taken.has(x.id));
}
/**
 * Whether the needs and the after of a unit are done.
 *
 * @param u - the unit
 * @returns whether they are done
 */
export function depsMet(u: Unit) {
  return [...u.needs, ...(u.after || [])].every((n) => records[n]);
}
/** The lanes in the order the lane queue starts them. */
export function startOrder() {
  const first: Record<string, number> = {};
  plan.units.forEach((u, i) => {
    if (!(u.lane in first)) first[u.lane] = i;
  });
  const waited = new Set(
    plan.units.flatMap((u) =>
      [...u.needs, ...(u.after || [])]
        .filter((n) => unitById[n] && unitById[n].lane !== u.lane)
        .map((n) => unitById[n].lane),
    ),
  );
  return [...lanes].sort(
    (a, b) =>
      Number(waited.has(b)) - Number(waited.has(a)) ||
      unitsOf(b).length - unitsOf(a).length ||
      first[a] - first[b],
  );
}
/**
 * Starts the run of a lane.
 *
 * @param lane - the lane
 */
export function startLane(lane: string) {
  laneState[lane] = "started";
  laneRuns.push(runLane(lane));
}
/**
 * The lanes that a started lane waits for while it is idle, those of the missing needs and after of
 * its next unit.
 *
 * @param lane - the lane
 * @returns the lanes it waits for
 */
export function waitsOn(lane: string) {
  const v = laneIdle[lane] && nextUnit(lane);
  return new Set(
    v
      ? [...v.needs, ...(v.after || [])]
          .filter((n) => !records[n] && unitById[n])
          .map((n) => unitById[n].lane)
      : [],
  );
}

/**
 * With one lane, the PR whose last unit this is gets built, checked and reviewed before the next
 * unit starts. A failure stops the lane, so no later PR is built on it.
 *
 * @param u - the last unit of the PR
 * @param lane - the lane
 * @returns the unit at which the lane stops, or null when it goes on
 */
export async function prStage(u: Unit, lane: string) {
  const pr = prAt[u.id];
  prStarted.add(pr.id);
  let ok: Awaited<ReturnType<typeof sureIntegrate>> = false;
  try {
    ok = await sureIntegrate(pr, plan.prs.indexOf(pr));
  } catch (e) {
    report.prs.push({
      pr: pr.id,
      branch: pr.branch,
      integrated: false,
      note: errText(e),
    });
  }
  if (ok) return (await cleanStep(pr.id, null, lane)).stop ? u.id : null;
  report.stoppedLanes.push({
    lane,
    unit: u.id,
    reason: `the PR stage of ${pr.id} failed, so the units after it do not start`,
  });
  return u.id;
}
/**
 * Carries out a rewind. The range (the unit, the later units of its lane and the fork branches that
 * go with them) is drained first (none of it starts, the running ones finish). Then the recovery
 * role saves the edits, backs up the lane, removes the child worktrees of the range and resets the
 * lane, and the state of the range is set back, with what the earliest join or rebase of a unit of
 * the range recorded (the commits it moved, what the line held, the commit it sat on).
 *
 * @param lane - the lane
 * @param u - the unit that asked
 * @param c - the answer of the consultation, with the range
 * @returns whether the rewind was carried out
 */
export async function doRewind(lane: string, u: Unit, c: Consulted | undefined) {
  // the recovery role works on the lane for a while: no PR chain moves it in that time
  rewinding[lane] = (rewinding[lane] || 0) + 1;
  try {
    return await rewindLane(lane, u, c);
  } finally {
    rewinding[lane]--;
    bump();
  }
}
/** The body of {@link doRewind}. */
async function rewindLane(lane: string, u: Unit, c: Consulted | undefined) {
  if (!c?.rewind) throw new Error(`rewind: no range is named for ${u.id}`);
  const { target, range } = c.rewind;
  const key = `${target}: ${range.join(", ")}`;
  if ((rewinds[key] || 0) >= 2) {
    refusedRewinds.push({
      lane,
      unit: u.id,
      target,
      range,
      reason: `the range ${range.join(", ")} was rewound twice already`,
      decision: c.reason,
    });
    return false;
  }
  await until(() => range.every((id) => !running.has(id)));
  const snap = range
    .map((id) => snaps[id])
    .filter((x) => x !== undefined)
    .sort((a, b) => a.seq - b.seq)[0];
  const started = (id: string) => prStarted.has(String(plan.prs[prIndexOf(id)]?.id));
  const shas = Object.fromEntries(
    unitsOf(lane)
      .filter((v) => !range.includes(v.id) && records[v.id] && records[v.id].sha)
      .map((v) => [
        v.id,
        snap && snap.shas[v.id] && !started(v.id) ? snap.shas[v.id] : records[v.id].sha,
      ]),
  );
  const ids = histOf[lane];
  let resetTo: string | undefined | null = null;
  for (let i = ids.findIndex((id) => range.includes(id)) - 1; i >= 0 && !resetTo; i--)
    if (shas[ids[i]] && inLane(unitById[ids[i]])) resetTo = shas[ids[i]];
  resetTo = resetTo || (snap ? snap.baseOf[lane] : baseOf[lane]) || runBase();
  const kids = [
    ...new Set<string>(
      range
        .map((id) => unitById[id])
        .filter((v) => v.branch !== undefined)
        .map(lineOf),
    ),
  ].filter((k) => madeLines.has(k));
  const at = `${DIR}/rescued/rewind-${slug(target)}-${nextSaveSeq()}`;
  const asked = {
    event: "rewind",
    unit: u.id,
    lane,
    wt: wtOf(lane),
    phase: "Implement",
    design: (unitById[target] || u).design,
    what: `the decision agent chose to go back to ${target}: ${c.reason}. The range: ${range.join(", ")}. Save the uncommitted edits (the patch ${at}.patch, the untracked files under ${at}/) and the commits after ${resetTo} (under ${at}/commits), make the reference refs/rounds/${args.version}/rewind/${slug(target)} (git update-ref, not a branch) at the head of lane/${args.version}/${lane}, only when it does not exist yet (an earlier try of yours made it: then leave it, and the commits it saved, as they are)${kids.length ? `, save the commits of the child worktrees ${kids.map(wtOf).join(", ")} under ${at}/commits as well and remove those worktrees and their branches` : ""}, and reset the worktree to ${resetTo}. ok is true only when the head is ${resetTo} and git status --porcelain prints nothing.`,
  };
  const { v: done } = await recoverUntil(
    () => asked,
    async (r) => ({ ok: !!r?.ok, errors: r?.ok ? [] : [r?.note || "no answer"] }),
    { ok: false, errors: [] as string[] },
  );
  if (!done.ok) return false;
  rewinds[key] = (rewinds[key] || 0) + 1;
  for (const id of range) {
    delete records[id];
    delete snaps[id];
    taken.delete(id);
  }
  for (const [id, sha] of Object.entries(shas)) records[id].sha = sha;
  for (const k of kids) {
    joined.delete(k);
    madeLines.delete(k);
    delete baseOf[k];
    delete covered[k];
  }
  if (snap) {
    covered[lane] = new Set(snap.covered[lane] || []);
    if (snap.baseOf[lane]) baseOf[lane] = snap.baseOf[lane];
    else delete baseOf[lane];
  }
  report.commits = report.commits.filter((x) => !range.includes(x.unit));
  rewound[target] = c.reason;
  report.planChanges.push({
    unit: u.id,
    choice: "rewind",
    change: [`back to ${target}: ${range.join(", ")} are done again from ${resetTo}`],
    reason: c.reason,
    saved: at,
  });
  bump();
  return true;
}
/**
 * Runs one lane, its lines beside each other, and gives every unit it leaves a state at its end.
 *
 * @param lane - the lane
 */
export async function runLane(lane: string) {
  const st: LaneRun = {
    broken: null,
    idle: new Set(),
    lines: [...new Set(unitsOf(lane).map(lineOf))],
  };
  try {
    // a stop or a refusal inside its recovery stops this lane only; the end of the usage ends all
    const ws = await sureWorktree(lane, lane).catch((e: unknown) => {
      if (usageStop()) throw e;
      return { ok: false, errors: [errText(e)] };
    });
    // a lane whose worktree could not be made stops alone
    st.broken = ws && ws.ok ? null : "(setup)";
    if (st.broken)
      report.stoppedLanes.push({
        lane,
        unit: st.broken,
        reason: `the worktree of the lane could not be made${ws && "errors" in ws && ws.errors.length ? `: ${ws.errors.join("; ")}` : ""}`,
      });
    // A unit's own errors are caught in runLine. One that gets out of it (a failed clean, a PR stage,
    // a rewind that cannot be done) stops the lane and goes to the report, and the other lanes go on.
    await parallel(
      st.lines.map((line) => async () => {
        try {
          await runLine(lane, line, st);
        } catch (e) {
          const at = unitsOf(lane).find((x) => lineOf(x) === line && !records[x.id])?.id ?? line;
          report.stoppedLanes.push({ lane, unit: at, reason: errText(e) });
          // the lines of a lane wait for each other's units, so the others stop too
          st.broken ||= at;
          bump();
        }
      }),
    );
    // the lane has ended and no unit moves into it any more, so its build output goes, except with
    // one lane, whose worktree the whole stage uses next
    laneState[lane] = "ended";
    if (!ONE_LANE) await cleanStep(`${lane} end`, null, lane, "all");
  } finally {
    // an error of the script outside a unit leaves no unit of the lane without a state, so no other
    // lane waits for ever
    const left = unitsOf(lane).filter((x) => !records[x.id] && !running.has(x.id));
    for (const x of left)
      setDone(x.id, { unit: x.id, failed: true, blockedBy: `${lane}: the lane ended` });
    if (left.length)
      report.stoppedLanes.push({
        lane,
        unit: left[0].id,
        reason: `the lane ended before ${left.map((x) => x.id).join(", ")}`,
      });
    laneState[lane] = "ended";
    laneIdle[lane] = false;
    bump();
  }
}
/**
 * Runs the units of one line of a lane. A line ends when every unit of its lane is done, since a
 * rewind may hand it its units again.
 *
 * @param lane - the lane
 * @param line - the line, the lane itself or one of its fork branches
 * @param st - the run of the lane, shared by its lines
 */
export async function runLine(lane: string, line: string, st: LaneRun) {
  const next = () => unitsOf(lane).find((x) => lineOf(x) === line && !taken.has(x.id));
  const idle = (b: boolean) => {
    if (b) st.idle.add(line);
    else st.idle.delete(line);
    laneIdle[lane] = st.idle.size === st.lines.length;
    bump();
  };
  const stopAt = (u: Unit, reason: string) => {
    report.failedUnits.push({ unit: u.id, reason });
    if (!records[u.id]) setDone(u.id, { unit: u.id, failed: true, stopped: true });
    report.stoppedLanes.push({ lane, unit: u.id, reason });
    st.broken = u.id;
  };
  const rewindOrStop = async (u: Unit, rw: Consulted | undefined) => {
    if (await doRewind(lane, u, rw)) return true;
    stopAt(
      u,
      refusedRewinds.some((x) => x.unit === u.id && x.target === rw?.rewind?.target)
        ? `the rewind to ${rw?.rewind?.target} was refused: ${rw?.rewind?.range.join(", ")} was rewound twice already, so the lane stops`
        : `the rewind to ${rw?.rewind?.target} could not be carried out, so the lane stops`,
    );
    return false;
  };
  for (;;) {
    idle(true);
    await until(() => {
      const v = next();
      return v
        ? st.broken ||
            records[v.id] ||
            (depsMet(v) &&
              prevInLane[v.id].every((n) => records[n]) &&
              !held.has(lane) &&
              !waitsForPr(v))
        : // a line with no unit left ends with its lane, or at once when the lane stopped
          st.broken || unitsOf(lane).every((x) => records[x.id]);
    });
    idle(false);
    const u = next();
    if (!u) break;
    taken.add(u.id);
    // the units of its batch are built with it
    const batch = batchOf(u);
    for (const m of batch.slice(1)) taken.add(m.id);
    if (args.done && args.done[u.id] && records[u.id]) {
      if (ONE_LANE && !st.broken && prAt[u.id]) {
        // a PR that an earlier run built and reviewed is taken as it is, as with several lanes (the
        // lane may be past it, so its stage could not run again); the last PR is always built
        const pr = prAt[u.id];
        const at = plan.prs.indexOf(pr);
        const done = args.donePrs?.[pr.id];
        if (done && at < plan.prs.length - 1) {
          adoptPr(pr, at, done.commits);
          bump();
        } else st.broken = await prStage(u, lane);
      }
      continue;
    }
    // the child worktree of a fork branch starts at the head of its lane, the commit of the unit
    // before the fork
    if (!st.broken && line !== lane && !madeLines.has(line)) {
      const p = prevInLane[u.id][0];
      const base = (p && records[p] && records[p].sha) || baseOf[lane] || runBase();
      // a stop or a refusal inside its recovery stops this lane only; the end of the usage ends all
      const w = await sureWorktree(lane, line, base).catch((e: unknown) => {
        if (usageStop()) throw e;
        return { ok: false, errors: [errText(e)] };
      });
      if (w && w.ok) {
        madeLines.add(line);
        baseOf[line] = base;
        // the line starts at the commit of the unit before the fork, which holds what that unit
        // needed from other lanes; later units of the lane may have fetched more, which the
        // line does not hold
        if (p)
          for (const id of coveredOf(lane))
            if (needClosure(unitById[p]).has(id)) coveredOf(line).add(id);
      } else {
        report.stoppedLanes.push({
          lane,
          unit: u.id,
          reason: `the child worktree ${wtOf(line)} could not be made${"errors" in w && w.errors.length ? `: ${w.errors.join("; ")}` : ""}`,
        });
        st.broken = u.id;
      }
    }
    if (st.broken) {
      report.blocked.push({ unit: u.id, because: `${st.broken}: the lane was stopped` });
      setDone(u.id, { unit: u.id, failed: true, blockedBy: st.broken });
      continue;
    }
    let rewind: Consulted | undefined | null = null;
    for (const m of batch) running.add(m.id);
    try {
      const rec = await unitSlot(() => runUnit(unitById[u.id] || u));
      for (const m of batch) running.delete(m.id);
      if (rec && rec.rewind) rewind = rec.rewind;
      else if (rec && rec.replanned) {
        // the plan changed under the unit, so it or its parts start again where the plan puts them
        report.failures.push({
          stage: u.id,
          what: `the unit stopped before its commit, and the decision agent chose ${rec.replanned}`,
          choice: rec.replanned,
          reason: `its edits are saved in ${rec.saved}`,
        });
        for (const m of batch) taken.delete(m.id);
        bump();
      } else if (rec && rec.stopped) {
        st.broken = u.id;
        report.stoppedLanes.push({
          lane,
          unit: u.id,
          reason: "the decision agent chose stop, or the edits could not be saved",
        });
      }
    } catch (e) {
      // the unit counts as running until the recovery role has left the lane, so that no PR chain
      // or rewind moves the lane under it
      if (rewindOf(e)) rewind = rewindOf(e);
      else {
        // a stop from a consultation or the recovery role, a refused operation or a script error
        const msg = errText(e);
        // the recovery role gets the last word before a stop of the decision agent
        let saved: string | null = null;
        if (
          msg.startsWith("stop: the decision agent") &&
          !(e as { noLastChance?: boolean }).noLastChance
        )
          try {
            saved = await lastChance(unitById[u.id] || u, msg);
          } catch (e2) {
            if (rewindOf(e2)) rewind = rewindOf(e2);
            else report.failedUnits.push({ unit: u.id, reason: errText(e2) });
          }
        if (saved) {
          report.failures.push({
            stage: u.id,
            what: `the lane would have stopped (${msg}); the recovery agent repaired it`,
            choice: "recovery",
            reason: `the edits are saved in ${saved}`,
          });
          for (const m of batch) taken.delete(m.id);
          bump();
        } else if (!rewind) {
          report.failedUnits.push({ unit: u.id, reason: msg });
          setDone(u.id, { unit: u.id, failed: true, stopped: true });
          // an error of the script stops the lane, the recovery role repairs the state, and the lane
          // goes on when it can
          let r: Awaited<ReturnType<typeof recover>> = null;
          if (!/^(stop|refused):/.test(msg))
            try {
              const asked = {
                event: "stopped lane",
                unit: u.id,
                lane,
                wt: wtOf(line),
                phase: "Implement",
                design: u.design,
                what: msg,
              };
              r = await recover(asked);
              // a second look, with the stronger model, before the lane stops
              if (r && !r.ok) r = await recover(asked);
            } catch (e2) {
              report.failedUnits.push({
                unit: u.id,
                reason: errText(e2),
              });
            }
          if (!r || !r.ok) {
            report.stoppedLanes.push({ lane, unit: u.id, reason: msg });
            st.broken = u.id;
          } else
            report.failures.push({
              stage: u.id,
              what: `the lane stopped (${msg}); the recovery agent repaired it`,
              choice: "recovery",
              reason: r.note,
            });
        }
      }
    } finally {
      for (const m of batch) running.delete(m.id);
      bump();
    }
    if (rewind) await rewindOrStop(u, rewind);
    // the recovery of a low disk may answer a rewind too
    let low: boolean | undefined = false;
    try {
      low = (await cleanStep(u.id, u.id, line)).stop;
    } catch (e) {
      if (!rewindOf(e)) throw e;
      low = !(await rewindOrStop(u, rewindOf(e)));
    }
    if (low && !st.broken) st.broken = u.id;
    // the PR stage runs after the last unit of the PR, which is the last unit of a batch when the PR
    // ends with one
    const tail = batch[batch.length - 1]!;
    if (ONE_LANE && !st.broken && records[tail.id] && prAt[tail.id])
      st.broken = await prStage(tail, lane);
  }
}
/**
 * The lane queue runs at most MAX_LANES lanes at once, and a waiting lane starts when one has
 * ended, in this order: a lane that other lanes wait for first, then the longer one, then the order
 * of the plan. When every started lane waits for a lane that has not started, that lane starts over
 * the limit, and the start is reported as a warning.
 */
export async function schedule() {
  for (;;) {
    const order = startOrder();
    for (const l of order)
      if (!laneState[l] && lanes.filter((x) => laneState[x] === "started").length < MAX_LANES)
        startLane(l);
    const started = lanes.filter((l) => laneState[l] === "started");
    const stuck =
      started.length > 0 &&
      started.every((l) => waitsOn(l).size > 0 && [...waitsOn(l)].every((m) => !laneState[m]));
    const need =
      stuck && order.find((l) => !laneState[l] && started.some((s) => waitsOn(s).has(l)));
    if (need) {
      planWarnings.push({
        after: "the lane queue",
        warning: `every started lane (${started.join(", ")}) waited for the lane ${need}, which had not started, so it started over the limit of ${MAX_LANES} lanes`,
      });
      startLane(need);
      continue;
    }
    if (lanes.every((l) => laneState[l] === "ended")) return;
    await changed;
  }
}
