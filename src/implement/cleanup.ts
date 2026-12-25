// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runStep } from "#core";

import { REPO, ROOT, P, TOOL } from "./config.ts";
import { args } from "./input.ts";
import { lanes, targetOf, wtOf } from "./plan.ts";
import { errText, recover, rewindOf } from "./recovery.ts";
import type { CleanOutput } from "./runner.ts";
import { cleanUnit } from "./runner.ts";
import { CLEAN_SCHEMA, GATHER_SCHEMA } from "./schemas.ts";
import { madeLines, report, records, audits } from "./state.ts";

/**
 * The backup references of the lanes that ended well. A backup is kept for a lane that stopped and
 * for a lane whose recovery could not go on, since the backup is where such a failure is looked at;
 * the rewind references are never listed.
 *
 * @returns the names of the references to delete, under refs/rounds/<version>/backup/
 */
export function finishedBackups() {
  const bad = new Set([
    ...(report.stoppedLanes as { lane?: string }[]).map((s) => s.lane),
    ...(report.recovery as { ok?: boolean; lane?: string }[])
      .filter((r) => !r.ok)
      .map((r) => r.lane),
  ]);
  const refs = new Set<string>();
  for (const l of new Set([...lanes, ...madeLines])) {
    if (bad.has(l)) continue;
    refs.add(l);
    refs.add(l.replace(/[^A-Za-z0-9-]+/g, "-"));
  }
  return [...refs].sort();
}

/**
 * Every command is given with literal paths, so only what the script names is removed. The backup
 * references of the lanes that ended well go; every other reference under refs/rounds/ and every
 * branch whose name starts with backup stays.
 */
export function removeCommands(names: string[], final: boolean) {
  const cmds: string[] = [];
  for (const l of names)
    cmds.push(
      `git worktree remove --force ${wtOf(l)}`,
      `git branch -D lane/${args.version}/${l}`,
      `rm -rf ${targetOf(l)}`,
    );
  if (final) {
    for (const a of [...audits].sort())
      cmds.push(
        `git worktree remove --force ${wtOf(a)}`,
        `git branch -D lane/${args.version}/${a}`,
        `rm -rf ${targetOf(a)}`,
      );
    for (const l of [...lanes, ...madeLines])
      if (!names.includes(l)) cmds.push(`rm -rf ${targetOf(l)}`);
    for (const r of finishedBackups())
      cmds.push(`git update-ref -d refs/rounds/${args.version}/backup/${r}`);
  }
  return cmds;
}

/**
 * The evidence comes from one agent and the script decides, so nothing is deleted before the
 * evidence is known. A worktree goes only when it is clean and every commit that git cherry marks
 * as missing from the PR branches is of a unit that a PR holds: the fixes of a PR are folded into
 * its commits, so the diff of a commit of the lane differs from the one of the PR although the
 * unit is in it. A commit with no unit (a standard submodule) or of a unit that no PR holds keeps
 * the lane.
 *
 * @param names - the lanes and lines whose worktrees may go
 * @param into - the branch git cherry compares with
 * @param final - whether this is the cleanup at the end of the run
 * @param held - the units that the PR branches hold
 * @returns the lanes whose worktrees were removed; the others are looked at again by a later cleanup
 */
export async function cleanupLanes(
  names: string[],
  into: string,
  final: boolean,
  held: ReadonlySet<string>,
) {
  const removable: string[] = [];
  // a lane that is looked at again has the verdict of this look only
  for (const l of names) {
    const at = report.kept.findIndex((k) => (k as { name?: string }).name === l);
    if (at >= 0) report.kept.splice(at, 1);
  }
  if (names.length) {
    const g = await runStep(
      "cleanup evidence",
      "gather",
      { repo: REPO, root: ROOT, version: args.version, into, lanes: names },
      { schema: GATHER_SCHEMA, phase: "Cleanup" },
    );
    for (const l of names) {
      const e = g && g.lanes.find((x) => x.name === l);
      if (!e) {
        report.kept.push({ name: l, place: wtOf(l), reason: "no evidence returned" });
        continue;
      }
      const dirty = e.status.trim() !== "";
      // a commit that the PR branches lack keeps the lane, as a commit for a standard submodule or
      // the commit of a failed unit does
      const missing = e.cherry
        .split("\n")
        .filter((x) => /^\+\s+\w+/.test(x.trim()))
        .map((x) => x.trim().split(/\s+/)[1]!);
      const units = new Map((e.plus ?? []).map((x) => [x.sha, x.unit.trim()]));
      const plus = missing.some((sha) => {
        const unit = units.get(sha);
        return !unit || !held.has(unit);
      });
      if (dirty || plus)
        report.kept.push({
          name: l,
          place: wtOf(l),
          reason: dirty
            ? "the worktree has uncommitted changes"
            : "the lane has commits that no unit of a PR made (a commit for a standard submodule or the commit of a failed unit)",
        });
      else removable.push(l);
    }
  }
  if (!removable.length && !final) return removable;
  const c = await runStep(
    "cleanup remove",
    "remove",
    { repo: REPO, commands: removeCommands(removable, final) },
    { schema: CLEAN_SCHEMA, phase: "Cleanup" },
  );
  if (c) for (const k of c.kept) report.kept.push(k);

  return removable;
}
/**
 * After each unit of every lane (failed and stopped ones too) and each PR stage of one lane,
 * clean-unit.mjs removes the unit's audit worktrees and targets and the regenerable bulk of the
 * lane target (args.cleanTarget), and logs the free disk; below args.minFreeGB it stops the lane.
 * When a lane ends, its whole build output goes. The script runs no command, so an agent runs it,
 * as with unit-commit.mjs.
 *
 * @param tag - the unit or stage the clean comes after
 * @param unitId - the unit whose audit worktrees go, or null
 * @param lane - the lane or line whose target is cleaned
 * @param mode - what goes from the lane target, by default args.cleanTarget
 * @returns the output of clean-unit.mjs, with stop true when the lane stops
 */
export async function cleanStep(tag: string, unitId: string | null, lane: string, mode?: string) {
  const own = [...audits].filter((n) => unitId && n.startsWith(`audit-${unitId}-`));
  const input = {
    root: ROOT,
    runPrefix: P.runDirPrefix,
    regenerable: TOOL.regenerable,
    repo: REPO,
    mode: mode || args.cleanTarget || P.cleanTarget || "regenerable",
    minFreeGB: [args.minFreeGB, P.minFreeGB].find((v) => typeof v === "number") ?? null,
    laneTarget: targetOf(lane),
    laneBranch: `lane/${args.version}/${lane}`,
    audits: own.map((n) => ({
      wt: wtOf(n),
      target: targetOf(n),
      branch: `lane/${args.version}/${n}`,
    })),
  };
  const log = (v: CleanOutput, at: string) => {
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
  let v = await cleanUnit(`clean ${tag}`, input);
  log(v, tag);
  // on low disk the recovery role removes regenerable files, and the lane stops only when that is
  // not enough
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
      if (rewindOf(e)) throw e;
      v = { ...v, message: `${v.message}; ${errText(e)}` };
    }
    if (r) {
      v = await cleanUnit(`clean ${tag} again`, input);
      log(v, `${tag} again`);
    }
  }
  if (v.stop) report.stoppedLanes.push({ lane, unit: tag, reason: v.message });
  return v;
}
