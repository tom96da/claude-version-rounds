// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { OUT, REPO, ROOT } from "./config.ts";
import { run } from "./core/run.ts";
import { lanes, targetOf, wtOf } from "./plan.ts";
import { CLEAN_SCHEMA, GATHER_SCHEMA } from "./schemas.ts";
import { madeLines, report } from "./state.ts";
import { audits } from "./unit.ts";

export const gatherPrompt = (
  names,
  into,
) => `Work in ${REPO}. Read only, change nothing. For each lane in ${JSON.stringify(names)} (worktree ${ROOT}/wt/<lane>, branch lane/${args.version}/<lane>) return the output of \`git -C <worktree> status --porcelain\` as "status" (empty text when it prints nothing) and the output of \`git cherry ${into} lane/${args.version}/<lane>\` as "cherry". Never touch ${REPO} itself or any remote.
Final reply: the schema.`;

/** Every command is given with literal paths, so the agent removes only what the script names. */
export const removePrompt = (names, final) => {
  const cmds = [];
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

${final ? `Delete no backup branch: put each existing branch whose name starts with backup in "kept" with the reason "backup of a fold". Keep the logs in ${ROOT} and ${OUT}.` : ""}
Put in "kept" each command that failed, with the place and the reason; list nothing else. Never touch ${REPO} itself or any remote. Run no push.
Final reply: the schema.`;
};

/**
 * The evidence comes from one agent and the script decides, so nothing is deleted before the
 * evidence is known. A worktree goes only when it is clean and git cherry shows no commit that the
 * PR branches lack.
 */
export async function cleanupLanes(names, into, final) {
  const removable = [];
  if (names.length) {
    const g = await run("haiku", gatherPrompt(names, into), {
      label: "cleanup evidence",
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
      // a commit that the PR branches lack keeps the lane: a commit for a standard submodule or the commit of a failed unit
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
    phase: "Cleanup",
    schema: CLEAN_SCHEMA,
  });
  if (c) for (const k of c.kept) report.kept.push(k);
}
