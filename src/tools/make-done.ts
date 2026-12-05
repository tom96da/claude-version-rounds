/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Builds the `done` input of the implementation round from what an earlier run left: the journals
 * of its runs, which tell the units that reached their last step, and the lane branches, which
 * tell the commit each of them holds now. It writes nothing and changes no branch.
 *
 * usage: node make-done.mjs <units.json> <repo root> [--base <branch>] [--done <file>]
 *   [--journal <journal.jsonl>]...
 * `--done` is the `done` of an earlier resume (the `done` object, or this tool's output); a unit in
 * it stays done while its commit is still on its lane branch. Prints {@link Report}.
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

/** A unit of the table, as far as this tool reads it. */
interface Unit {
  id: string;
  lane: string;
  kind: string;
  title?: string;
  branch?: string;
}

/** One entry of the `done` input. */
interface Done {
  lane: string;
  sha: string;
  extra: string;
  subject: string;
}

/** A commit of a lane branch. */
interface Commit {
  sha: string;
  subject: string;
}

/** The commits that follow the last finished unit of a lane branch. */
interface Unfinished {
  lane: string;
  branch: string;
  /** The last commit of a finished unit, or the base when none is. */
  after: string;
  /** The commits above it, oldest first: a unit that was committed but did not finish, or others. */
  commits: Commit[];
}

/** What the tool prints. */
interface Report {
  /** The `done` input. */
  done: Record<string, Done>;
  /** Lane branches with commits above their last finished unit; the user decides to rewind them. */
  unfinished: Unfinished[];
  /** What the tool could not settle by itself. */
  notes: string[];
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) if (args[i] === name && args[i + 1]) out.push(args[i + 1]!);
  return out;
};
const positional = args.filter(
  (a, i) => !a.startsWith("--") && !["--base", "--done", "--journal"].includes(args[i - 1] ?? ""),
);
const [unitsFile, root] = positional;
if (!unitsFile || !root) {
  console.error(
    "usage: node make-done.mjs <units.json> <repo root> [--base <branch>] [--done <file>] [--journal <journal.jsonl>]...",
  );
  process.exit(2);
}
const base = flag("--base")[0] ?? "main";
const git = (...a: string[]) =>
  execFileSync("git", ["-C", root, ...a], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
const tryGit = (...a: string[]) => {
  try {
    return git(...a);
  } catch {
    return null;
  }
};

const table = JSON.parse(await readFile(unitsFile, "utf8")) as { version: string; units: Unit[] };
const byId = new Map(table.units.map((u) => [u.id, u]));
const notes: string[] = [];

/** The records of the journals: the last result of each label, and the label of each key. */
const results = new Map<string, unknown>();
for (const file of flag("--journal")) {
  const labels = new Map<string, string>();
  for (const line of (await readFile(file, "utf8")).split("\n").filter(Boolean)) {
    const e = JSON.parse(line) as { type: string; key?: string; label?: string; result?: unknown };
    if (e.type === "started" && e.key && e.label) labels.set(e.key, e.label);
    else if (e.type === "result" && e.key && labels.has(e.key))
      results.set(labels.get(e.key)!, e.result);
  }
}

/** A unit that reached its last step: its commit was recorded and its clean ran. */
const finished = new Map<string, { subject: string }>();
for (const u of table.units) {
  if (u.kind !== "commit") continue;
  const rec = results.get(`record ${u.id}`) as { ok?: boolean; subject?: string } | undefined;
  const clean = results.get(`clean ${u.id}`) as { ok?: boolean; stop?: boolean } | undefined;
  if (rec?.ok && rec.subject && clean?.ok && !clean.stop)
    finished.set(u.id, { subject: rec.subject });
}
// the units of an earlier resume
const doneFile = flag("--done")[0];
if (doneFile) {
  const raw = JSON.parse(await readFile(doneFile, "utf8")) as { done?: Record<string, Done> };
  for (const [id, d] of Object.entries(raw.done ?? raw) as [string, Done][])
    if (byId.has(id) && !finished.has(id)) finished.set(id, { subject: d.subject });
}

/** The commits of a branch above the base, oldest first. */
const commitsOf = (branch: string): Commit[] | null => {
  const out = tryGit("log", "--reverse", "--format=%H%x1f%s", `${base}..${branch}`);
  if (out === null) return null;
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha = "", subject = ""] = l.split("\x1f");
      return { sha, subject };
    });
};

const done: Record<string, Done> = {};
const lanes = [...new Set(table.units.map((u) => u.lane))];
const branchOf = (lane: string) => `lane/${table.version}/${lane}`;
const onLane = new Map<string, Commit[]>();
for (const lane of lanes) {
  const c = commitsOf(branchOf(lane));
  if (c) onLane.set(lane, c);
}

for (const [id, f] of finished) {
  const u = byId.get(id)!;
  // a commit of a fork branch is on the branch of its line until the join cherry-picks it
  const lists = [onLane.get(u.lane) ?? []];
  if (u.branch !== undefined) lists.push(commitsOf(`${branchOf(u.lane)}+${u.branch}`) ?? []);
  const hits = lists.map((l) => l.filter((c) => c.subject === f.subject));
  const found = hits.find((h) => h.length) ?? [];
  if (found.length === 1) {
    done[id] = { lane: u.lane, sha: found[0]!.sha, extra: "", subject: f.subject };
  } else {
    notes.push(
      found.length
        ? `${id}: ${found.length} commits of ${branchOf(u.lane)} have the subject "${f.subject}"; it is not done`
        : `${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}"; it is not done`,
    );
  }
}

// the commits above the last finished unit of each lane, and the commits between the finished ones
// that no unit names (a submodule commit of a unit, or a copy picked from another lane), whose
// `extra` the user settles
const unfinished: Unfinished[] = [];
for (const [lane, commits] of onLane) {
  const shas = new Set(
    Object.values(done)
      .filter((d) => d.lane === lane)
      .map((d) => d.sha),
  );
  const last = commits.map((c) => c.sha).findLastIndex((s) => shas.has(s));
  const above = commits.slice(last + 1);
  if (above.length)
    unfinished.push({
      lane,
      branch: branchOf(lane),
      after: last >= 0 ? commits[last]!.sha : base,
      commits: above,
    });
  const between = commits.slice(0, last + 1).filter((c) => !shas.has(c.sha));
  if (between.length)
    notes.push(
      `${branchOf(lane)} holds ${between.length} commit(s) between finished units that no unit names (${between.map((c) => c.subject).join("; ")}): a submodule commit belongs in the \`extra\` of its unit as <parent>..<last commit>; a copy picked from another lane does not`,
    );
}

console.log(JSON.stringify({ done, unfinished, notes } satisfies Report));
