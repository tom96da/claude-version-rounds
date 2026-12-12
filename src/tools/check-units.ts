/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Checks a units table of the implementation round against the rules of its lanes, branches and
 * PRs, and against the design files it names.
 *
 * usage: node check-units.mjs <units.json> [repo root, default: the working directory]
 * Prints {@link Report} and exits 1 when errors is not empty.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

/** A unit of the table. */
interface Unit {
  id: string;
  design: string;
  section: string;
  model: string;
  lane: string;
  needs: string[];
  after: string[];
  kind: string;
  title?: string;
  files: string[];
  checks: string[];
  bench?: string;
  measureRequests: string[];
  branch?: string;
  batch?: string;
}

/** A PR of the table. */
interface Pr {
  id: string;
  branch: string;
  units: string[];
  overLimit?: string;
}

/** What the tool prints. */
interface Report {
  /** Whether errors is empty. */
  ok: boolean;
  /** The rules the table breaks. */
  errors: string[];
  /** What the table allows but may need a reason. */
  warnings: string[];
  /** The longest chain of units that wait for each other, in order; empty for a circular table. */
  criticalPath: string[];
  /** The units that can run at each step of the plan, step by step; empty for a circular table. */
  widths: number[];
}

/** units.json. */
interface Table {
  version: string;
  prs: Pr[];
  units: Unit[];
  sharedFiles?: string[];
}

const file = process.argv[2];
const root = process.argv[3] ?? process.cwd();
const errors: string[] = [];
const warnings: string[] = [];
const err = (m: string) => errors.push(m);

const exists = async (p: string) => {
  try {
    return await readFile(p, "utf8");
  } catch {
    return null;
  }
};
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let t: Table;
try {
  t = JSON.parse(await readFile(file!, "utf8"));
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      errors: [`cannot read ${file}: ${(e as Error).message}`],
      warnings,
      criticalPath: [],
      widths: [],
    } satisfies Report),
  );
  process.exit(1);
}

if (!isStr(t.version)) err("version is missing");
if (!Array.isArray(t.prs) || !t.prs.length) err("prs is missing or empty");
if (!Array.isArray(t.units) || !t.units.length) err("units is missing or empty");
if (t.sharedFiles !== undefined && !isStrs(t.sharedFiles))
  err("sharedFiles is not a list of paths");
if (errors.length) {
  console.log(
    JSON.stringify({ ok: false, errors, warnings, criticalPath: [], widths: [] } satisfies Report),
  );
  process.exit(1);
}

const KINDS = ["commit", "measure", "task"];
const MODELS = ["sonnet", "haiku"];
const byId = new Map<string, Unit>();
for (const u of t.units) {
  if (!isStr(u.id)) {
    err("a unit has no id");
    continue;
  }
  if (byId.has(u.id)) err(`unit id ${u.id} is not unique`);
  byId.set(u.id, u);
  if (!isStr(u.design)) err(`${u.id}: design is missing`);
  if (!isStr(u.section)) err(`${u.id}: section is missing`);
  if (!MODELS.includes(u.model)) err(`${u.id}: model is not one of ${MODELS.join(", ")}`);
  if (!isStr(u.lane)) err(`${u.id}: lane is missing`);
  else if (!/^[A-Za-z0-9_-]+$/.test(u.lane) || u.lane === "integration")
    err(`${u.id}: lane ${u.lane} must be letters, digits, _ or - and not "integration"`);
  if (!isStrs(u.needs)) err(`${u.id}: needs is not a list of ids`);
  // after names the units that should finish first, an order dependency. The unit runs even when
  // one of them failed.
  if (u.after === undefined) u.after = [];
  else if (!isStrs(u.after)) err(`${u.id}: after is not a list of ids`);
  if (!KINDS.includes(u.kind)) err(`${u.id}: kind is not one of ${KINDS.join(", ")}`);
  if (u.kind === "commit" && !isStr(u.title)) err(`${u.id}: a commit unit has no title`);
  if (!isStrs(u.files)) err(`${u.id}: files is not a list of paths`);
  if (!isStrs(u.checks)) err(`${u.id}: checks is not a list of commands`);
  if (u.bench !== undefined && !["baseline", "gate"].includes(u.bench))
    err(`${u.id}: bench is not baseline or gate`);
  if (!isStrs(u.measureRequests)) err(`${u.id}: measureRequests is not a list of ids`);
  // the branch names the child worktree and its git branch beside the lane's
  if (u.branch !== undefined && !(isStr(u.branch) && /^[A-Za-z0-9_-]+$/.test(u.branch)))
    err(`${u.id}: branch is not a name of letters, digits, _ or -`);
  // the units of one batch are built in a row by one implementer
  if (u.batch !== undefined && !(isStr(u.batch) && /^[A-Za-z0-9_-]+$/.test(u.batch)))
    err(`${u.id}: batch is not a name of letters, digits, _ or -`);
}
if (errors.length) {
  console.log(
    JSON.stringify({ ok: false, errors, warnings, criticalPath: [], widths: [] } satisfies Report),
  );
  process.exit(1);
}

// needs and after name a unit, no cycle
for (const u of t.units) {
  for (const n of u.needs) if (!byId.has(n)) err(`${u.id}: needs ${n}, which is not a unit`);
  for (const n of u.after) if (!byId.has(n)) err(`${u.id}: after ${n}, which is not a unit`);
  for (const n of u.after) if (u.needs.includes(n)) err(`${u.id}: ${n} is in both needs and after`);
}
// The units before a unit in its lane count as needs, since a lane runs its units one after
// another. A unit of a fork branch follows the unit before it in its branch, and the first one
// follows the lane unit before the fork. A unit without a branch skips the branch units before it,
// and a join (a lane unit that needs a unit of a branch) follows the last unit of that branch.
const branchOf = (u: Unit) => (u.branch === undefined ? null : `${u.lane}\u0000${u.branch}`);
const prevInLane = new Map<string, string[]>();
const lastOfBranch = new Map<string, string>();
{
  const lastTrunk = new Map<string, string>();
  for (const u of t.units) {
    const b = branchOf(u);
    const prev = b
      ? lastOfBranch.has(b)
        ? lastOfBranch.get(b)
        : lastTrunk.get(u.lane)
      : lastTrunk.get(u.lane);
    prevInLane.set(u.id, prev === undefined ? [] : [prev]);
    if (b) lastOfBranch.set(b, u.id);
    else lastTrunk.set(u.lane, u.id);
  }
  for (const u of t.units) {
    if (branchOf(u)) continue;
    for (const n of u.needs) {
      const k = byId.has(n) && byId.get(n)!.lane === u.lane ? branchOf(byId.get(n)!) : null;
      if (k && !prevInLane.get(u.id)!.includes(lastOfBranch.get(k)!))
        prevInLane.get(u.id)!.push(lastOfBranch.get(k)!);
    }
  }
}
const state = new Map<string, number>();
const visit = (id: string, stack: string[]) => {
  if (state.get(id) === 2) return;
  if (state.get(id) === 1) {
    err(`needs and after are circular: ${[...stack, id].join(" -> ")}`);
    return;
  }
  state.set(id, 1);
  const deps = [...byId.get(id)!.needs, ...byId.get(id)!.after, ...prevInLane.get(id)!];
  for (const n of deps) if (byId.has(n)) visit(n, [...stack, id]);
  state.set(id, 2);
};
for (const id of byId.keys()) visit(id, []);

// lane order: a unit never needs a unit that comes later in the same lane
const laneIndex = new Map<string, string[]>();
for (const u of t.units) {
  const list = laneIndex.get(u.lane)! ?? [];
  list.push(u.id);
  laneIndex.set(u.lane, list);
}
for (const u of t.units) {
  const list = laneIndex.get(u.lane)!;
  for (const n of [...u.needs, ...u.after]) {
    const other = byId.get(n)!;
    if (other && other.lane === u.lane && list.indexOf(n) > list.indexOf(u.id))
      err(`${u.id}: needs ${n}, which comes later in lane ${u.lane}`);
  }
}

// batches: the units of a lane that one implementer builds in a row, one commit after the other
const batches = new Map<string, Unit[]>();
for (const u of t.units)
  if (isStr(u.batch)) batches.set(u.batch, [...(batches.get(u.batch) ?? []), u]);
for (const [name, members] of batches) {
  const lanes = [...new Set(members.map((m) => m.lane))];
  if (lanes.length > 1) {
    err(`batch ${name} has units of two lanes (${lanes.join(", ")})`);
    continue;
  }
  const lane = lanes[0]!;
  const list = laneIndex.get(lane)!;
  const sorted = [...members].sort((x, y) => list.indexOf(x.id) - list.indexOf(y.id));
  const from = list.indexOf(sorted[0]!.id);
  const to = list.indexOf(sorted[sorted.length - 1]!.id);
  for (const id of list.slice(from, to + 1))
    if (!members.some((m) => m.id === id))
      err(`batch ${name} is not in a row of lane ${lane}: ${id} comes between its units`);
  for (const m of members) {
    if (m.kind !== "commit")
      err(`${m.id} (batch ${name}) is not a commit unit: a batch builds commits only`);
    if (m.branch !== undefined)
      err(`${m.id} (batch ${name}) is on a fork branch: a batch stays on the lane`);
    if (m.bench !== undefined)
      err(`${m.id} (batch ${name}) has a bench: it is measured before its own review`);
    if (m.measureRequests.length)
      err(`${m.id} (batch ${name}) has measure requests: they are answered before its own start`);
  }
  // the lane is rebased onto the units of other lanes before a batch starts, not in the middle of it
  for (const m of sorted.slice(1))
    for (const n of m.needs) {
      const o = byId.get(n);
      if (o && o.lane !== lane)
        err(
          `${m.id} (batch ${name}) needs ${n} of lane ${o.lane}: only the first unit of a batch gets the code of another lane, since the lane is rebased before a batch starts`,
        );
    }
  // a unit outside the batch that needs a unit before the last one waits for the whole batch
  const last = sorted[sorted.length - 1]!.id;
  for (const v of t.units)
    if (v.batch !== name)
      for (const n of v.needs)
        if (members.some((m) => m.id === n) && n !== last)
          warnings.push(
            `${v.id} needs ${n}, which is in the middle of batch ${name}: it waits for the end of the batch`,
          );
}

// fork branches: a unit of a branch needs no unit of another branch, and a join comes after the
// last unit of every branch that it needs
for (const u of t.units) {
  for (const n of u.needs) {
    const o = byId.get(n)!;
    const k = o && branchOf(o);
    if (!k) continue;
    if (branchOf(u) && branchOf(u) !== k)
      err(`${u.id} (branch ${u.branch}) needs ${n} of another branch ${o.branch}`);
    const last = lastOfBranch.get(k)!;
    const list = laneIndex.get(u.lane)!;
    if (!branchOf(u) && o.lane === u.lane && list.indexOf(last) > list.indexOf(u.id))
      err(`${u.id} joins the branch ${o.branch} of lane ${u.lane} before its last unit ${last}`);
  }
}
// every branch is joined by a unit of its lane without a branch that needs one of its units
for (const [k, last] of lastOfBranch) {
  const lane = byId.get(last)!.lane;
  const joined = t.units.some(
    (u) =>
      u.lane === lane &&
      !branchOf(u) &&
      u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)!) === k),
  );
  if (!joined) err(`the branch ${byId.get(last)!.branch} of lane ${lane} is joined by no unit`);
}
// The order of the commits of a lane is the units without a branch in the table order, and before
// a join the units of the branches it joins in the table order, as the join cherry-picks them.
const histOf = new Map<string, string[]>();
for (const [lane] of laneIndex) {
  const out: string[] = [];
  const add = (keys: Set<string | null>) => {
    for (const v of t.units) if (keys.has(branchOf(v)) && !out.includes(v.id)) out.push(v.id);
  };
  for (const v of t.units.filter((x) => x.lane === lane && !branchOf(x))) {
    add(
      new Set(
        v.needs
          .filter((n) => byId.has(n) && byId.get(n)!.lane === lane && branchOf(byId.get(n)!))
          .map((n) => branchOf(byId.get(n)!)),
      ),
    );
    out.push(v.id);
  }
  for (const v of t.units) if (v.lane === lane && branchOf(v)) add(new Set([branchOf(v)]));
  histOf.set(lane, out);
}
// The lanes start in the order of their first unit in the table, and that order is topological, so
// a unit never waits for a unit of a lane that starts after its own.
const laneStart = new Map([...laneIndex.keys()].map((l, i) => [l, i]));
for (const u of t.units)
  for (const n of [...u.needs, ...u.after]) {
    const o = byId.get(n)!;
    if (o && laneStart.get(o.lane)! > laneStart.get(u.lane)!)
      err(`${u.id} (lane ${u.lane}) waits for ${n} of lane ${o.lane}, which starts after it`);
  }
// The script starts waiting lanes in its own order, a lane that other lanes wait for first, then
// the longer lane, then the table order. When a lane in that order waits for a lane that comes
// later in it, the plan may need the valve of the run.
{
  const waitsFor = new Map([...laneIndex.keys()].map((l) => [l, new Set<string>()]));
  for (const u of t.units)
    for (const n of [...u.needs, ...u.after])
      if (byId.has(n) && byId.get(n)!.lane !== u.lane) waitsFor.get(u.lane)!.add(byId.get(n)!.lane);
  const needed = (l: string) => [...waitsFor.values()].some((s) => s.has(l));
  const order = [...laneIndex.keys()].sort(
    (a, b) =>
      Number(needed(b)) - Number(needed(a)) ||
      laneIndex.get(b)!.length - laneIndex.get(a)!.length ||
      laneStart.get(a)! - laneStart.get(b)!,
  );
  for (const [i, l] of order.entries())
    for (const m of waitsFor.get(l)!)
      if (order.indexOf(m) > i)
        warnings.push(
          `lane ${l} waits for lane ${m}, which the run starts after it: the plan may rely on starting a lane over the limit`,
        );
}

// every commit unit is in exactly one PR, every PR unit exists, and a PR touches at most 100 files
const seen = new Map<string, string>();
for (const pr of t.prs) {
  if (!isStr(pr.id) || !isStr(pr.branch) || !isStrs(pr.units)) {
    err("a PR needs id, branch and units");
    continue;
  }
  const files = new Set<string>();
  for (const id of pr.units) {
    if (!byId.has(id)) {
      err(`${pr.id}: unit ${id} does not exist`);
      continue;
    }
    if (seen.has(id)) err(`unit ${id} is in two PRs (${seen.get(id)} and ${pr.id})`);
    seen.set(id, pr.id);
    for (const f of byId.get(id)!.files) files.add(f);
  }
  if (files.size > 100) {
    // a PR over the limit carries the reason in `overLimit`, and the user decides each time
    // whether to give up the review that has the limit
    if (isStr(pr.overLimit) && pr.overLimit.trim())
      warnings.push(
        `${pr.id} touches ${files.size} files, over the limit of 100: ${pr.overLimit.trim()}`,
      );
    else
      err(`${pr.id} touches ${files.size} files, the limit is 100, and it has no overLimit reason`);
  }
}
for (const u of t.units)
  if (u.kind === "commit" && !seen.has(u.id)) err(`commit unit ${u.id} is in no PR`);
// a PR stage runs after the last unit of a PR, so it cannot run inside a batch
for (const [name, members] of batches) {
  const prs = [...new Set(members.map((m) => seen.get(m.id)).filter((x) => x !== undefined))];
  if (prs.length > 1)
    err(`batch ${name} is in two PRs (${prs.join(", ")}): a PR stage cannot run inside a batch`);
}
// the commits of a branch enter the lane only at its join, so a PR cannot end inside a branch
for (const [k, last] of lastOfBranch) {
  const lane = byId.get(last)!.lane;
  const join = t.units.find(
    (u) =>
      u.lane === lane &&
      !branchOf(u) &&
      u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)!) === k),
  );
  if (!join) continue;
  for (const v of t.units)
    if (
      branchOf(v) === k &&
      v.kind === "commit" &&
      seen.has(v.id) &&
      seen.get(v.id) !== seen.get(join.id)
    )
      err(
        `${v.id} (branch ${v.branch}) is in ${seen.get(v.id)}, but its join ${join.id} is in ${seen.get(join.id)}`,
      );
}
// With one lane the PR branches are pointers at the last unit of each PR, so the PRs and their
// units follow the order of the commits of the lane, and each PR ends (its boundary) before the
// first unit of the next one.
if (laneIndex.size === 1) {
  const [lane] = [...laneIndex][0]!;
  const list = histOf.get(lane)!;
  // the last unit of the PRs before, in the order of the commits, since the script sorts the units
  // inside a PR itself
  let prev = null as { pr: string; unit: string; pos: number } | null;
  for (const pr of t.prs) {
    if (!isStrs(pr.units)) continue;
    let last = prev;
    for (const id of pr.units) {
      const pos = list.indexOf(id);
      if (pos < 0) continue;
      if (prev && pos < prev.pos)
        err(
          `${pr.id}: unit ${id} comes before ${prev.unit} (${prev.pr}) in lane ${lane}; with one lane the PRs follow the order of the commits of the lane`,
        );
      if (!last || pos > last.pos) last = { pr: pr.id, unit: id, pos };
    }
    prev = last;
  }
}
// a dependency on another lane brings the commit of the unit it needs into the lane
for (const u of t.units)
  for (const n of u.needs)
    if (byId.has(n) && byId.get(n)!.lane !== u.lane)
      warnings.push(
        `${u.id} (lane ${u.lane}) needs ${n} of lane ${byId.get(n)!.lane}: the lane is rebased onto its commit`,
      );
// an after on another lane only orders the start: the lane does not get the commit of that unit
for (const u of t.units)
  for (const n of u.after ?? [])
    if (byId.has(n) && byId.get(n)!.lane !== u.lane && !u.needs.includes(n))
      warnings.push(
        `${u.id} (lane ${u.lane}) is after ${n} of lane ${byId.get(n)!.lane}: after only orders the start and brings no code; use needs when ${u.id} builds on the code of ${n}`,
      );

const prOrder = new Map(t.prs.map((pr, i) => [pr.id, i]));

/**
 * The units each unit waits for, directly or not, which tell the units that can run at the same
 * time. withAfter counts the order dependencies too, which keep two units from running at the same
 * time but bring no code.
 */
const ancestors = { code: new Map<string, Set<string>>(), all: new Map<string, Set<string>>() };
const anc = (id: string, withAfter = false): Set<string> => {
  const memo = withAfter ? ancestors.all : ancestors.code;
  if (memo.has(id)) return memo.get(id)!;
  const s = new Set<string>();
  memo.set(id, s);
  const u = byId.get(id)!;
  const deps = [...u.needs, ...(withAfter ? u.after : []), ...prevInLane.get(id)!];
  for (const n of deps) {
    if (!byId.has(n)) continue;
    s.add(n);
    for (const a of anc(n, withAfter)) s.add(a);
  }
  return s;
};
// the PRs are built in the order of the list, so a commit unit depends, also through units that
// are in no PR, only on units of its own PR or an earlier one
if (!errors.some((e) => e.includes("circular"))) {
  for (const u of t.units) {
    if (u.kind !== "commit" || !seen.has(u.id)) continue;
    for (const n of anc(u.id)) {
      if (seen.has(n) && prOrder.get(seen.get(n)!)! > prOrder.get(seen.get(u.id)!)!) {
        err(`${u.id} (${seen.get(u.id)}) depends on ${n}, which is in the later ${seen.get(n)}`);
      }
    }
  }
}
const branches = t.prs.map((pr) => pr.branch);
for (const b of new Set(branches.filter((b, i) => branches.indexOf(b) !== i)))
  err(`the branch name ${b} is used by two PRs`);
const shared = new Set(t.sharedFiles ?? []);
const ids = [...byId.keys()];
// units that can run at the same time (neither needs the other, directly or not) and touch one file
if (!errors.some((e) => e.includes("circular"))) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = byId.get(ids[i]!)!;
      const b = byId.get(ids[j]!)!;
      if (anc(a.id, true).has(b.id) || anc(b.id, true).has(a.id)) continue;
      if (a.lane === b.lane) {
        // two lines of one lane (a branch and another branch or the lane) that touch one file
        // conflict at the join, which the integrator resolves, so it is a warning
        const line = (u: Unit) => (u.branch === undefined ? "the lane" : `branch ${u.branch}`);
        for (const f of a.files.filter((x) => b.files.includes(x)))
          warnings.push(
            `${a.id} (${line(a)}) and ${b.id} (${line(b)}) of lane ${a.lane} can run at the same time and both touch ${f}`,
          );
        continue;
      }
      for (const f of a.files.filter((x) => b.files.includes(x))) {
        if (shared.has(f)) warnings.push(`${a.id} and ${b.id} both touch the shared file ${f}`);
        else
          err(
            `${a.id} and ${b.id} can run at the same time and both touch ${f}, which is not in sharedFiles`,
          );
      }
    }
  }
}

// A unit follows the unit before it in its lane or branch. With no needs or after between them,
// directly or through other units, nothing makes it wait, and it could run beside it.
const circular = errors.some((e) => e.includes("circular"));
if (!circular) {
  const explicit = new Map<string, Set<string>>();
  const reach = (id: string): Set<string> => {
    const memo = explicit.get(id);
    if (memo) return memo;
    const r = new Set<string>();
    explicit.set(id, r);
    for (const n of [...byId.get(id)!.needs, ...byId.get(id)!.after]) {
      if (!byId.has(n)) continue;
      r.add(n);
      for (const a of reach(n)) r.add(a);
    }
    return r;
  };
  for (const u of t.units) {
    const [p] = prevInLane.get(u.id)!;
    if (p === undefined) continue;
    const prev = byId.get(p)!;
    // the first unit of a branch follows the lane unit it forks from; a join follows the units of
    // the branches it joins
    if (branchOf(u) && branchOf(prev) !== branchOf(u)) continue;
    if (u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)!) && !branchOf(u))) continue;
    if (reach(u.id).has(p) || prev.lane !== u.lane) continue;
    warnings.push(
      `${u.id} (lane ${u.lane}) only follows ${p} by the order of its lane, with no needs or after between them: it could run beside ${p} on another lane or a branch, or it needs the dependency written`,
    );
  }
}
// The critical path and the width of each step, from the dependencies that make a unit wait.
let criticalPath: string[] = [];
let widths: number[] = [];
if (!circular) {
  const depth = new Map<string, number>();
  const via = new Map<string, string | undefined>();
  const level = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    let best = 0;
    let from: string | undefined;
    const u = byId.get(id)!;
    for (const n of [...u.needs, ...u.after, ...prevInLane.get(id)!]) {
      if (!byId.has(n)) continue;
      const d = level(n);
      if (d > best) {
        best = d;
        from = n;
      }
    }
    depth.set(id, best + 1);
    via.set(id, from);
    return best + 1;
  };
  for (const id of byId.keys()) level(id);
  let end: string | undefined;
  for (const [id, d] of depth) if (end === undefined || d > depth.get(end)!) end = id;
  for (let at = end; at !== undefined; at = via.get(at)) criticalPath.unshift(at);
  widths = Array.from({ length: criticalPath.length }, () => 0);
  for (const d of depth.values()) widths[d - 1]!++;
}

// the design file and the section exist
const cache = new Map<string, string | null>();
for (const u of t.units) {
  const p = path.resolve(root, u.design);
  if (!cache.has(p)) cache.set(p, await exists(p));
  const text = cache.get(p)!;
  if (text === null) {
    err(`${u.id}: design file ${u.design} does not exist`);
    continue;
  }
  const re = new RegExp(`^#{1,6}\\s+(?:[A-Za-z]+[- ])?${esc(u.section)}(?:[.\\s:]|$)`, "m");
  if (!re.test(text)) err(`${u.id}: ${u.design} has no heading for section ${u.section}`);
}

console.log(
  JSON.stringify({
    ok: errors.length === 0,
    errors,
    warnings,
    criticalPath,
    widths,
  } satisfies Report),
);
process.exit(errors.length ? 1 : 0);
