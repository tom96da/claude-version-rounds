// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { BASE, DIR, MAX_LANES, MAX_UNITS, P, REPO, ROOT, SC, TOOL } from "./config.ts";
import { limit } from "../core/limit.ts";
import { run } from "./core/run.ts";
import { unitCommit } from "./core/runner.ts";
import { covered, held, integrate, prIndexOf, snaps, waitsForPr } from "./integrate.ts";
import {
  ONE_LANE,
  histOf,
  lanes,
  lineOf,
  plan,
  planWarnings,
  prAt,
  prevInLane,
  targetOf,
  unitById,
  wtOf,
} from "./plan.ts";
import { nextSaveSeq, recover, slug } from "./recovery.ts";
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
} from "./state.ts";
import { audits, runUnit } from "./unit.ts";

/**
 * The worktree of a lane is made when the lane starts (the lane queue), the child worktree of a
 * fork branch when the branch starts, at the head of its lane.
 */
export const makeWorktree = (lane, base = BASE) =>
  run(
    "haiku",
    `Work in ${REPO}. When the directory ${wtOf(lane)} exists already as a worktree of the branch lane/${args.version}/${lane}, return ok true at once and run nothing. Otherwise run \`bash ${SC}/mkwt.sh ${REPO} ${ROOT} ${TOOL.worktreeSetup} ${args.version} ${lane} ${base}\` and return ok true when the last line it prints is "worktree ${wtOf(lane)}". It makes a worktree outside the project and runs the worktree setup of the project. Run no other command that changes the repository.`,
    { label: `worktree ${lane}`, phase: "Setup", schema: GIT_SCHEMA },
  );
/**
 * ---------- run: the lane queue, the unit queue and the PRs one after another ---------- After
 * each unit of every lane (failed and stopped ones too) and each PR stage of one lane,
 * clean-unit.mjs removes the unit's audit worktrees and targets and the regenerable bulk of the
 * lane target (args.cleanTarget), and logs the free disk; below args.minFreeGB it stops the lane.
 * When a lane ends, its whole build output goes. The script runs no command, so an agent runs it,
 * as with unit-commit.mjs.
 */
export const cleanStep = async (tag, unitId, lane, mode?) => {
  const own = [...audits].filter((n) => unitId && n.startsWith(`audit-${unitId}-`));
  const input = {
    root: ROOT,
    runPrefix: P.runDirPrefix,
    regenerable: TOOL.regenerable,
    repo: REPO,
    mode: mode || args.cleanTarget || "regenerable",
    minFreeGB: typeof args.minFreeGB === "number" ? args.minFreeGB : null,
    laneTarget: targetOf(lane),
    laneBranch: `lane/${args.version}/${lane}`,
    audits: own.map((n) => ({
      wt: wtOf(n),
      target: targetOf(n),
      branch: `lane/${args.version}/${n}`,
    })),
  };
  const log = (v, at) => {
    for (const n of own)
      if ((v.removed || []).some((x) => x.startsWith(`${wtOf(n)} and `))) audits.delete(n);
    const entry = {
      at,
      freeBefore: v.freeBefore,
      freeAfter: v.freeAfter,
      removedBytes: v.removedBytes || 0,
      removed: v.removed || [],
      kept: v.kept || [],
      errors: v.errors,
    };
    report.disk.push(entry);
    if (unitId && records[unitId]) records[unitId].disk = entry;
  };
  let v = await unitCommit(`clean ${tag}`, "Implement", "", input, "clean-unit.mjs");
  log(v, tag);
  // low disk: the recovery role removes regenerable files, and the lane stops only when that is not enough
  if (v.stop) {
    let r = null;
    try {
      r = await recover({
        event: "low disk",
        unit: unitId || tag,
        lane,
        wt: wtOf(lane),
        phase: "Implement",
        what: v.message,
      });
    } catch (e) {
      if (e && e.rewind) throw e;
      v = { ...v, message: `${v.message}; ${e && e.message ? e.message : e}` };
    }
    if (r) {
      v = await unitCommit(`clean ${tag} again`, "Implement", "", input, "clean-unit.mjs");
      log(v, `${tag} again`);
    }
  }
  if (v.stop) report.stoppedLanes.push({ lane, unit: tag, reason: v.message });
  return v;
};
/**
 * One lane: the PR whose last unit this is gets built, checked and reviewed before the next unit
 * starts; a failure stops the lane, so no later PR is built on it
 */
export const prStage = async (u, lane) => {
  const pr = prAt[u.id];
  prStarted.add(pr.id);
  let ok: any = false;
  try {
    ok = await integrate(pr, plan.prs.indexOf(pr));
  } catch (e) {
    report.prs.push({
      pr: pr.id,
      branch: pr.branch,
      integrated: false,
      note: String(e && e.message ? e.message : e),
    });
  }
  if (ok) return (await cleanStep(pr.id, null, lane)).stop ? u.id : null;
  report.stoppedLanes.push({
    lane,
    unit: u.id,
    reason: `the PR stage of ${pr.id} failed, so the units after it do not start`,
  });
  return u.id;
};

/** The reason of a rewind, by the unit that is done again; its implementer reads it. */
export const rewound = {};
/**
 * One range is rewound at most twice: a third rewind of it is refused, its lane stops, and the case
 * goes to the end report
 */
export const rewinds = {};
export const refusedRewinds = [];
/**
 * A rewind: the range (the unit, the later units of its lane and the fork branches that go with
 * them) is drained first (none of it starts, the running ones finish). Then the recovery role saves
 * the edits, backs up the lane, removes the child worktrees of the range and resets the lane, and
 * the state of the range is set back, with what the earliest join or rebase of a unit of the range
 * recorded (the commits it moved, what the line held, the commit it sat on).
 */
export const doRewind = async (lane, u, c) => {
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
    .filter(Boolean)
    .sort((a, b) => a.seq - b.seq)[0];
  const started = (id) => prStarted.has((plan.prs[prIndexOf(id)] || {}).id);
  const shas = Object.fromEntries(
    unitsOf(lane)
      .filter((v) => !range.includes(v.id) && records[v.id] && records[v.id].sha)
      .map((v) => [
        v.id,
        snap && snap.shas[v.id] && !started(v.id) ? snap.shas[v.id] : records[v.id].sha,
      ]),
  );
  const ids = histOf[lane];
  let resetTo = null;
  for (let i = ids.indexOf(ids.find((id) => range.includes(id))) - 1; i >= 0 && !resetTo; i--)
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
  const r = await recover({
    event: "rewind",
    unit: u.id,
    lane,
    wt: wtOf(lane),
    phase: "Implement",
    design: (unitById[target] || u).design,
    what: `the decision agent chose to go back to ${target}: ${c.reason}. The range: ${range.join(", ")}. Save the uncommitted edits (the patch ${at}.patch, the untracked files under ${at}/) and the commits after ${resetTo} (under ${at}/commits), make the branch backup-rewind-${slug(target)} at the head of lane/${args.version}/${lane}${kids.length ? `, save the commits of the child worktrees ${kids.map(wtOf).join(", ")} under ${at}/commits as well and remove those worktrees and their branches` : ""}, and reset the worktree to ${resetTo}. ok is true only when the head is ${resetTo} and git status --porcelain prints nothing.`,
  });
  if (!r || !r.ok) return false;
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
};

/**
 * A unit takes a unit slot only after its needs, its after and the unit before it on its line are
 * done, so a waiting unit holds no slot. The lines of a lane (the lane worktree, and a child
 * worktree for each fork branch) run beside each other, each taking its units in the order of the
 * live plan.
 */
export const unitSlot = limit(MAX_UNITS);
export const nextUnit = (lane) => unitsOf(lane).find((x) => !taken.has(x.id));
export const depsMet = (u) => [...u.needs, ...(u.after || [])].every((n) => records[n]);
export async function runLane(lane) {
  const st = { broken: null, idle: new Set(), lines: [...new Set(unitsOf(lane).map(lineOf))] };
  try {
    const ws = await makeWorktree(lane);
    // a lane whose worktree could not be made stops alone
    st.broken = ws && ws.ok ? null : "(setup)";
    if (st.broken)
      report.stoppedLanes.push({
        lane,
        unit: st.broken,
        reason: "the worktree of the lane could not be made",
      });
    await Promise.all(st.lines.map((line) => runLine(lane, line, st)));
    // the lane has ended, so no unit moves into it any more: its build output goes, except with one lane, whose worktree
    // the whole stage uses next
    laneState[lane] = "ended";
    if (!ONE_LANE) await cleanStep(`${lane} end`, null, lane, "all");
  } finally {
    // an error of the script outside a unit leaves no unit of the lane without a state, so no other lane waits for ever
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
/** A line ends when every unit of its lane is done, since a rewind may hand it its units again */
export async function runLine(lane, line, st) {
  const next = () => unitsOf(lane).find((x) => lineOf(x) === line && !taken.has(x.id));
  const idle = (b) => {
    if (b) st.idle.add(line);
    else st.idle.delete(line);
    laneIdle[lane] = st.idle.size === st.lines.length;
    bump();
  };
  const stopAt = (u, reason) => {
    report.failedUnits.push({ unit: u.id, reason });
    if (!records[u.id]) setDone(u.id, { unit: u.id, failed: true, stopped: true });
    report.stoppedLanes.push({ lane, unit: u.id, reason });
    st.broken = u.id;
  };
  const rewindOrStop = async (u, rw) => {
    if (await doRewind(lane, u, rw)) return true;
    stopAt(
      u,
      refusedRewinds.some((x) => x.unit === u.id && x.target === rw.rewind.target)
        ? `the rewind to ${rw.rewind.target} was refused: ${rw.rewind.range.join(", ")} was rewound twice already, so the lane stops`
        : `the rewind to ${rw.rewind.target} could not be carried out, so the lane stops`,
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
        : unitsOf(lane).every((x) => records[x.id]);
    });
    idle(false);
    const u = next();
    if (!u) break;
    taken.add(u.id);
    if (args.done && args.done[u.id] && records[u.id]) {
      if (ONE_LANE && !st.broken && prAt[u.id]) st.broken = await prStage(u, lane);
      continue;
    }
    // the child worktree of a fork branch starts at the head of its lane: the commit of the unit before the fork
    if (!st.broken && line !== lane && !madeLines.has(line)) {
      const p = prevInLane[u.id][0];
      const base = (p && records[p] && records[p].sha) || baseOf[lane] || runBase();
      const w = await makeWorktree(line, base);
      if (w && w.ok) {
        madeLines.add(line);
        baseOf[line] = base;
      } else {
        report.stoppedLanes.push({
          lane,
          unit: u.id,
          reason: `the child worktree ${wtOf(line)} could not be made`,
        });
        st.broken = u.id;
      }
    }
    if (st.broken) {
      report.blocked.push({ unit: u.id, because: `${st.broken}: the lane was stopped` });
      setDone(u.id, { unit: u.id, failed: true, blockedBy: st.broken });
      continue;
    }
    let rewind = null;
    running.add(u.id);
    try {
      const rec = await unitSlot(() => runUnit(unitById[u.id] || u));
      running.delete(u.id);
      if (rec && rec.rewind) rewind = rec.rewind;
      else if (rec && rec.replanned) {
        // the plan changed under the unit: it starts again where the plan puts it now, or its parts do
        report.failures.push({
          stage: u.id,
          what: `the unit stopped before its commit, and the decision agent chose ${rec.replanned}`,
          choice: rec.replanned,
          reason: `its edits are saved in ${rec.saved}`,
        });
        taken.delete(u.id);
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
      running.delete(u.id);
      if (e && e.rewind) rewind = e.rewind;
      else {
        // a stop from a consultation or the recovery role, a refused operation, or an error of the script
        const msg = String(e && e.message ? e.message : e);
        report.failedUnits.push({ unit: u.id, reason: msg });
        setDone(u.id, { unit: u.id, failed: true, stopped: true });
        // an error of the script is a stopped lane: the recovery role repairs the state, and the lane goes on when it can
        let r = null;
        if (!/^(stop|refused):/.test(msg))
          try {
            r = await recover({
              event: "stopped lane",
              unit: u.id,
              lane,
              wt: wtOf(line),
              phase: "Implement",
              design: u.design,
              what: msg,
            });
          } catch (e2) {
            report.failedUnits.push({
              unit: u.id,
              reason: String(e2 && e2.message ? e2.message : e2),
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
    if (rewind) await rewindOrStop(u, rewind);
    // the recovery of a low disk may answer a rewind too
    let low = false;
    try {
      low = (await cleanStep(u.id, u.id, line)).stop;
    } catch (e) {
      if (!(e && e.rewind)) throw e;
      low = !(await rewindOrStop(u, e.rewind));
    }
    if (low && !st.broken) st.broken = u.id;
    if (ONE_LANE && !st.broken && records[u.id] && prAt[u.id]) st.broken = await prStage(u, lane);
  }
}
/**
 * The lane queue: at most MAX_LANES lanes in progress, a waiting lane starts when one has ended, in
 * this order: a lane that other lanes wait for first, then the longer one, then the order of the
 * plan. The valve: when every started lane waits for a lane that has not started, that lane starts
 * over the limit, and the start is reported as a warning.
 */
export const laneRuns = [];
export const startOrder = () => {
  const first = {};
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
      (waited.has(b) as any) - (waited.has(a) as any) ||
      unitsOf(b).length - unitsOf(a).length ||
      first[a] - first[b],
  );
};
export const startLane = (lane) => {
  laneState[lane] = "started";
  laneRuns.push(runLane(lane));
};
/**
 * The lanes that a started lane waits for: those of the missing needs and after of its next unit,
 * while it is idle
 */
export const waitsOn = (lane) => {
  const v = laneIdle[lane] && nextUnit(lane);
  return new Set(
    v
      ? [...v.needs, ...(v.after || [])]
          .filter((n) => !records[n] && unitById[n])
          .map((n) => unitById[n].lane)
      : [],
  );
};
export const schedule = async () => {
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
};
