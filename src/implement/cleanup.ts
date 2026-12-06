// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { run } from "#core";

import { OUT, REPO, ROOT, P, TOOL } from "./config.ts";
import { args } from "./input.ts";
import { lanes, targetOf, wtOf } from "./plan.ts";
import { errText, recover, rewindOf } from "./recovery.ts";
import type { CleanOutput } from "./runner.ts";
import { cleanUnit } from "./runner.ts";
import { CLEAN_SCHEMA, GATHER_SCHEMA } from "./schemas.ts";
import { madeLines, report, records, audits } from "./state.ts";

export function gatherPrompt(names: string[], into: string) {
  return `Work in ${REPO}. Read only, change nothing. For each lane in ${JSON.stringify(names)} (worktree ${ROOT}/wt/<lane>, branch lane/${args.version}/<lane>) return the output of \`git -C <worktree> status --porcelain\` as "status" (empty text when it prints nothing) and the output of \`git cherry ${into} lane/${args.version}/<lane>\` as "cherry". Never touch ${REPO} itself or any remote.
Final reply: the schema.`;
}

/** Every command is given with literal paths, so the agent removes only what the script names. */
export function removePrompt(names: string[], final: boolean) {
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
  }
  return `Work in ${REPO}. You remove what the implementation round made. The state of each worktree was checked already. Run these commands one by one, exactly as written, and go on after a command that fails: ${JSON.stringify(cmds)}. Run no other rm and no other git worktree command.

${final ? `Delete no backup: leave every reference under refs/rounds/ and every branch whose name starts with backup (an earlier run made branches) where it is, and list none of them. Keep the logs in ${ROOT} and ${OUT}.` : ""}
Put in "kept" each command that failed, with the place and the reason; list nothing else. Never touch ${REPO} itself or any remote. Run no push.
Final reply: the schema.`;
}

/**
 * The evidence comes from one agent and the script decides, so nothing is deleted before the
 * evidence is known. A worktree goes only when it is clean and git cherry shows no commit that the
 * PR branches lack.
 *
 * @param names - the lanes and lines whose worktrees may go
 * @param into - the branch git cherry compares with
 * @param final - whether this is the cleanup at the end of the run
 */
export async function cleanupLanes(names: string[], into: string, final: boolean) {
  const removable: string[] = [];
  if (names.length) {
    const g = await run("haiku", gatherPrompt(names, into), {
      label: "cleanup evidence",
      role: "runner",
      phase: "Cleanup",
      schema: GATHER_SCHEMA,
    });
    for (const l of names) {
      const e = g && g.lanes.find((x) => x.name === l);
      if (!e) {
        report.kept.push({ name: l, place: wtOf(l), reason: "no evidence returned" });
        continue;
      }
      const dirty = e.status.trim() !== "";
      // a commit that the PR branches lack keeps the lane, as a commit for a standard submodule or
      // the commit of a failed unit does
      const plus = e.cherry.split("\n").some((x) => /^\+\s+\w+/.test(x.trim()));
      if (dirty || plus)
        report.kept.push({
          name: l,
          place: wtOf(l),
          reason: dirty
            ? "the worktree has uncommitted changes"
            : "git cherry shows commits of the lane that the PR branches lack (a commit for a standard submodule or the commit of a failed unit)",
        });
      else removable.push(l);
    }
  }
  if (!removable.length && !final) return;
  const c = await run("haiku", removePrompt(removable, final), {
    label: "cleanup remove",
    role: "runner",
    phase: "Cleanup",
    schema: CLEAN_SCHEMA,
  });
  if (c) for (const k of c.kept) report.kept.push(k);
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
