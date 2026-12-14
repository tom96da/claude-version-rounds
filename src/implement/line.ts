// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The commits that the line of a unit holds: what git is checked for, how commits that the recovery
// role wrote are taken as the record, and the last call of that role before a lane stops.

import { BASE, DIR, MAX_REPAIRS, P } from "./config.ts";
import { args } from "./input.ts";
import type { Unit } from "./input.ts";
import { coveredOf, snaps, snapshot } from "./integrate.ts";
import { lineOf, plan, prevInLane, unitById, wtOf } from "./plan.ts";
import { nextSaveSeq, recoverUntil } from "./recovery.ts";
import { unitCommit } from "./runner.ts";
import {
  baseOf,
  guardStart,
  recordedBefore,
  recordedHead,
  records,
  report,
  repairs,
  restoreOf,
  slug,
} from "./state.ts";

/**
 * What the commits of a line must be, as verify checks them.
 *
 * @param own - the units of the line, in their order
 * @param contains - the units of other lines that the line holds
 * @param tip - the unit whose commit is HEAD, empty when the line has none of its own
 * @param head - the recorded head
 * @returns the words
 */
export function linePlaces(
  own: { unit: string }[],
  contains: { unit: string }[],
  tip: string,
  head: string,
) {
  const all = [...own, ...contains];
  const holds = all.length
    ? `it holds the commits of ${JSON.stringify(all)} (a rebase may give them new shas)`
    : "it holds no commit of this unit";
  const order =
    own.length > 1 ? `, those of ${own.map((o) => o.unit).join(", ")} in this order` : "";
  const at = tip
    ? `the commit of ${tip}`
    : contains.length
      ? `${head} or the commit of one of the units to bring in`
      : head;
  return `${holds}${order}, and HEAD is ${at}; the others may stand anywhere below HEAD`;
}

/**
 * The checks of the line of one unit.
 *
 * @param u - the unit
 * @returns what the line is checked with
 */
export function lineChecks(u: Unit) {
  const line = lineOf(u);
  const lane = u.lane;
  const resume = () => (args.done?.[u.id]?.at ? args.done[u.id] : null);
  const startBase = () => (guardStart && guardStart.branches[BASE]) || BASE;
  /** The head the unit starts from, which is its own commit when it resumes after its commit. */
  const recHead = () => resume()?.sha ?? recordedHead(lane, u.id);
  /** The commits that the lane may hold, by their subjects and by their trailers. */
  const named = () => {
    const own = resume();
    const recorded = Object.values(records).filter((r) => r.sha);
    const built = Object.values(args.donePrs || {}).flatMap((p) => p.commits);
    return {
      subjects: [
        ...new Set([
          ...recorded.map((r) => r.subject || unitById[r.unit]?.title),
          // the titles of the PRs of an earlier run, whose commits may have no trailer any more
          ...built.map((c) => c.message),
          ...(own?.subject ? [own.subject] : []),
        ]),
      ].sort(),
      known: [
        ...new Set([
          ...recorded.map((r) => r.unit),
          ...built.map((c) => c.unit),
          ...(own ? [u.id] : []),
        ]),
      ].sort(),
      standardsPaths: P.standardsCommitPaths,
    };
  };
  const commitOf = (id: string) => ({
    unit: id,
    old: records[id].sha,
    subject: records[id].subject || unitById[id]?.title,
  });
  /**
   * What verify reads: the units of this line before this one and those of other lines it holds.
   *
   * @param more - the units of other lines
   * @param keep - whether the commit that a resumed unit starts from stays on the line
   * @returns the input of verify
   */
  const input = (more: string[], keep: boolean) => {
    const resumed = keep ? resume() : null;
    const own = [
      ...recordedBefore(lane, u.id).map(commitOf),
      ...(resumed ? [{ unit: u.id, old: resumed.sha, subject: resumed.subject }] : []),
    ];
    const contains = [...new Set(more)]
      .filter((n) => records[n]?.sha && !own.some((o) => o.unit === n))
      .map(commitOf);
    const head = keep ? recHead() : recordedHead(lane, u.id);
    // the units of this line itself, whose last commit is the head: a fork line also lists the lane
    // units that it stands on
    const tip = own.filter((o) => lineOf(unitById[o.unit]!) === line).at(-1)?.unit ?? "";
    return { base: startBase(), head, units: own, contains, tip, ...named() };
  };
  const branch = () => `lane/${args.version}/${wtOf(line).split("/").pop()}`;
  const verify = (inp: unknown) =>
    unitCommit(`verify ${u.id}`, "Implement", `verify ${wtOf(line)}`, {
      ...(inp as object),
      branch: branch(),
    });
  /** Takes the commits that a recovery wrote as the record of the line. */
  const adopt = (v: Awaited<ReturnType<typeof verify>>) => {
    snapshot(u.id, lane);
    const own = resume();
    for (const x of v.units || []) {
      const old = records[x.unit]?.sha;
      if (records[x.unit]) records[x.unit].sha = x.new;
      if (own && x.unit === u.id) own.sha = x.new;
      // a rewind goes back to the commits as they are written now, not to the ones replaced
      for (const s of Object.values(snaps))
        if (old && s.shas[x.unit] === old) s.shas[x.unit] = x.new;
    }
    // a fork line with no commit of its own stands on its head, which holds what it forks from and
    // what it picked; with commits of its own it stands on the lane unit that it forks from, and a
    // lane stands on the commit below its own commits
    const first = plan.units.find((x) => lineOf(x) === line);
    const forkBase = first && first.branch !== undefined ? prevInLane[first.id]?.[0] : undefined;
    const holdsOwn = plan.units.some((x) => lineOf(x) === line && records[x.id]?.sha);
    if (forkBase && records[forkBase]?.sha)
      baseOf[line] = (!holdsOwn && v.head) || records[forkBase].sha;
    else if (v.below) baseOf[line] = v.below;
    for (const id of v.holds || [])
      if (unitById[id] && unitById[id].lane !== lane) coveredOf(line).add(id);
  };
  /**
   * Calls the recovery role for a change of the line, after which the unit starts again, and checks
   * the line by git. A unit that resumed after its commit is then built again.
   *
   * @param event - the event
   * @param what - what happened and what to do, in words
   * @param more - the units of other lines whose commits the line must hold
   * @returns whether the line holds, the errors that are left and what the agent said
   */
  const change = async (event: string, what: string, more: string[]) => {
    // the head moves with the change, so only a line with no commit of its own is held to it
    const asked = input(more, false);
    const { units: own, contains, head, tip } = asked;
    const result = await recoverUntil(
      (errors) => ({
        event,
        unit: u.id,
        lane,
        wt: wtOf(line),
        phase: "Implement",
        design: u.design,
        what: `${what}${errors.length ? `. Still wrong: ${errors.join("; ")}` : ""}`,
        accepts: `the worktree is clean and on ${branch()}; every commit of ${asked.base}..HEAD is the commit of a unit; ${linePlaces(own, contains, tip, head)}.`,
      }),
      async (r) => {
        const checked = await verify(own.length ? { ...asked, head: undefined } : asked);
        if (checked.ok && !r?.ok)
          return {
            ...checked,
            ok: false,
            errors: ["the recovery agent found that the work cannot go on"],
          };
        if (checked.ok) {
          adopt(checked);
          if (args.done && resume()) delete args.done[u.id];
        }
        return checked;
      },
      { ok: false, errors: [] as string[] },
    );
    return { ok: result.v.ok, errors: result.v.errors, said: result.said };
  };
  return { line, resume, startBase, recHead, named, input, branch, verify, adopt, change };
}

/**
 * The last call of the recovery role before a lane stops at a unit. When it makes the line hold, the
 * unit starts again with its saved edits.
 *
 * @param u - the unit
 * @param why - why the lane would stop
 * @returns where the edits were saved, or null when the lane stops
 */
export async function lastChance(u: Unit, why: string) {
  if ((repairs[u.id] || 0) >= MAX_REPAIRS) return null;
  repairs[u.id] = (repairs[u.id] || 0) + 1;
  const at = `${DIR}/rescued/${slug(u.id)}-stop-${nextSaveSeq()}`;
  const checks = lineChecks(u);
  const below = checks.input([], false).head;
  const done = await checks.change(
    "last chance",
    `${why}. The lane stops now unless you can make the work go on. When you can, save what ${u.id} changed (the uncommitted edits as the patch ${at}.patch, the untracked files under ${at}/, the commits after ${below} under ${at}/commits), take it out and repair what is in the way; the unit then starts again with it put back. Write ${at}.patch only when that file does not exist yet: when it does, an earlier try of yours saved already, and you leave what it saved as it is. When you cannot make the work go on, change nothing and answer ok false`,
    [...coveredOf(lineOf(u))],
  );
  if (!done.ok) {
    // an earlier try may have saved the edits before it gave up: the report says where they are
    report.failures.push({
      stage: u.id,
      what: `the lane stops at ${u.id}: ${why}. The recovery agent could not make the work go on (${done.said}); look in ${at}.patch and ${at}/ for edits that a try saved`,
      choice: "last chance",
    });
    return null;
  }
  restoreOf[u.id] = at;
  return at;
}
