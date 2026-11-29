/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Records the commit of a unit and points the PR branches of a run with one lane. Reads one
 * {@link Input} on stdin and prints one JSON line {"ok": bool, ..., "errors": [...]}.
 *
 * usage:
 *   node unit-commit.mjs record <worktree>
 *   node unit-commit.mjs remap <worktree>
 *   node unit-commit.mjs history <worktree>
 *   node unit-commit.mjs guard <repository>
 *   node unit-commit.mjs point <worktree> <branch>
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

/** The branches, the worktrees and a hash of the remote of a repository. */
interface Snapshot {
  /** The sha of each branch. */
  branches: Record<string, string>;
  worktrees: string[];
  /** A hash of `git ls-remote origin`. */
  remote: string;
}

/** A unit whose commit moves or is pointed at. */
interface UnitCommit {
  unit: string;
  /** The commit before a join or a rebase. */
  old?: string;
  /** The commit after it, missing when a fold rewrote the commits. */
  new?: string;
  /** The subject of the commit, which point compares. */
  subject?: string;
}

/** The input on stdin, with the fields of every mode. */
interface Input {
  /** record: the head before the unit. */
  parent?: string;
  /** record: the paths of the unit. */
  files?: string[];
  /** record: the paths the implementer reported. */
  changed?: string[];
  /** remap and point: the commit below the commits checked. */
  below?: string;
  /** remap: the last commit checked, HEAD when missing. history: the recorded head. */
  head?: string;
  /** remap and point: the units, in the order of their commits. */
  units?: UnitCommit[];
  /** history: the commit the lane starts from. */
  base?: string;
  /** history: the recorded subjects. */
  subjects?: string[];
  /** history and point: the paths of the project's standard submodules. */
  standardsPaths?: string[];
  /** guard: the prefixes of the run's own branches and of its worktrees. */
  own?: { branches?: string[]; worktrees?: string };
  /** guard: the snapshot taken at the start of the run. */
  start?: Snapshot;
  /** point: the commit to point the branch at. */
  sha?: string;
  /** point: whether sha must be the HEAD of the worktree. */
  atHead?: boolean;
}

const [mode, wt, branch] = process.argv.slice(2);
const errors: string[] = [];
const out: (o: object) => never = (o) => {
  console.log(JSON.stringify({ ok: errors.length === 0, ...o, errors }));
  process.exit(errors.length ? 1 : 0);
};
const git = (...a: string[]) =>
  execFileSync("git", ["-C", wt!, ...a], {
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
const countOf = (rev: string) =>
  git("ls-tree", "-r", "--name-only", rev).split("\n").filter(Boolean).length;
const under = (list: string[]) => (f: string) =>
  list.some((p) => f === p || f.startsWith(String(p).replace(/\/$/, "") + "/"));
/** A path that a commit which only adds a standard submodule touches. */
const standardsOnly = (f: string) => f === ".gitmodules" || under(a.standardsPaths || [])(f);
const filesOf = (sha: string) =>
  git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha)
    .split("\n")
    .filter(Boolean);

let input = "";
for await (const chunk of process.stdin) input += chunk;
let a: Input;
try {
  a = JSON.parse(input);
} catch (e) {
  errors.push(`the input is not JSON: ${(e as Error).message}`);
  out({});
}
if (
  !wt ||
  !["record", "point", "remap", "history", "guard"].includes(mode ?? "") ||
  (mode === "point" && !branch)
) {
  errors.push(
    "usage: record|remap|history <worktree> | point <worktree> <branch> | guard <repository>",
  );
  out({});
}

/**
 * Checks the commit of a unit. HEAD must be one commit on parent, no fixup, and touch a path of the
 * unit, where a listed directory counts. The worktree must be clean, and every path that HEAD
 * deletes (`git diff --diff-filter=D`) must be under files or changed. A deleted path outside them is a truncated tree
 * (`"truncated": true`). Prints sha, subject and files of HEAD.
 *
 * @returns never, since it prints and exits
 */
function record(): never {
  const sha = tryGit("rev-parse", "--verify", "HEAD^{commit}");
  const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
  if (!sha) errors.push("HEAD is not a commit");
  if (!parent) errors.push(`the head before the unit ${a.parent} is not a commit`);
  if (!sha || !parent) out({});
  const up = tryGit("rev-parse", "--verify", "HEAD^");
  if (up !== parent)
    errors.push(
      `HEAD ${sha} is not one commit on the head before the unit ${parent} (its parent is ${up || "none"}): the head of the lane is not the commit of this unit`,
    );
  const subject = git("log", "-1", "--format=%s", sha);
  if (/^(fixup|squash)!/.test(subject))
    errors.push(`HEAD is a ${subject.split("!")[0]} commit: ${subject}`);
  const files = filesOf(sha);
  const listed = a.files || [];
  const inUnit = under(listed);
  if (listed.length && !files.some(inUnit))
    errors.push(
      `HEAD ${sha} touches none of the unit's files ${JSON.stringify(listed)} (it touches ${JSON.stringify(files)})`,
    );
  const dirty = git("status", "--porcelain");
  if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
  // A commit made from a truncated index deletes paths that nobody deleted. A file count misses a
  // deletion that another file of the commit makes up for.
  const declared = under([...listed, ...(a.changed || [])]);
  const lost = git("diff", "--diff-filter=D", "--name-only", parent, sha)
    .split("\n")
    .filter(Boolean)
    .filter((f) => !declared(f));
  if (lost.length)
    errors.push(
      `HEAD ${sha} deletes ${lost.length} paths outside the unit's files and the reported paths: ${JSON.stringify(lost.slice(0, 20))}`,
    );
  out({ sha, subject, files, ...(lost.length ? { truncated: true, lost } : {}) });
}

const commitsOf = (from: string | undefined, to: string) =>
  (tryGit("log", "--reverse", "--format=%H%x09%s", `${from}..${to}`) || "")
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) }));

/**
 * Maps the units to their commits after a join or a rebase. below..head must be exactly the new
 * commits in order, and each new commit has the subject of its old one and changes the file count
 * of the tree as much as the old one did. Without "new" the new commits are below..head in order,
 * and only the subjects are compared. Prints the units with their new shas, and below as a sha.
 *
 * @returns never, since it prints and exits
 */
function remap(): never {
  const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
  if (!below) {
    errors.push(`the base ${a.below} is not a commit`);
    out({});
  }
  const head = a.head || "HEAD";
  const logged = commitsOf(below, head).map((c) => c.sha);
  const units = [];
  for (const [i, u] of (a.units || []).entries()) {
    const read = u.new === undefined;
    const o = tryGit("rev-parse", "--verify", `${u.old}^{commit}`);
    const n = read ? logged[i] || null : tryGit("rev-parse", "--verify", `${u.new}^{commit}`);
    if (read && !n) {
      errors.push(`${u.unit}: ${a.below}..${head} has no commit at its place ${i + 1}`);
      continue;
    }
    if (!o || !n) {
      errors.push(`${u.unit}: ${!o ? u.old : u.new} is not a commit`);
      continue;
    }
    const so = git("log", "-1", "--format=%s", o);
    const sn = git("log", "-1", "--format=%s", n);
    if (so !== sn)
      errors.push(`${u.unit}: the new commit ${n} has the subject "${sn}", the old one "${so}"`);
    const delta = (c: string) =>
      countOf(c) - (tryGit("rev-parse", "--verify", `${c}^`) ? countOf(`${c}^`) : 0);
    if (!read && delta(o) !== delta(n))
      errors.push(
        `${u.unit}: the new commit ${n} changes the file count by ${delta(n)}, the old one by ${delta(o)}`,
      );
    units.push({ unit: u.unit, old: o, new: n, subject: sn });
  }
  const want = units.map((u) => u.new);
  if (JSON.stringify(logged) !== JSON.stringify(want))
    errors.push(
      `the commits ${a.below}..${head} are not the new commits in order: expected ${JSON.stringify(want)}, found ${JSON.stringify(logged)}`,
    );
  out({ units, below });
}

/**
 * Checks the history of a lane. HEAD must be the recorded head, and every commit of base..HEAD
 * has a recorded subject. A commit that only adds a standard submodule, touching only .gitmodules
 * and the standardsPaths, is passed over.
 *
 * @returns never, since it prints and exits
 */
function history(): never {
  const head = git("rev-parse", "HEAD");
  const want = tryGit("rev-parse", "--verify", `${a.head}^{commit}`);
  if (head !== want)
    errors.push(
      `the head of the lane is ${head}, not the recorded ${a.head} (${want || "not a commit"})`,
    );
  const subjects = new Set(a.subjects || []);
  const stray = commitsOf(a.base, "HEAD").filter(
    (c) => !subjects.has(c.subject) && !filesOf(c.sha).every(standardsOnly),
  );
  if (stray.length)
    errors.push(
      `commits of the lane that no unit record names: ${JSON.stringify(stray.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`,
    );
  out({ head });
}

/**
 * Without start, prints the snapshot of the repository. With it, checks that no branch or worktree
 * outside the run's own was made, moved or removed and that the remote is unchanged.
 *
 * @returns never, since it prints and exits
 */
function guard(): never {
  const branches = Object.fromEntries(
    git("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads")
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split(" ")),
  );
  const worktrees = git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice(9));
  const remote = createHash("sha256")
    .update(tryGit("ls-remote", "origin") ?? "(no remote)")
    .digest("hex");
  const now = { branches, worktrees, remote };
  if (!a.start) out({ snapshot: now });
  const own = a.own || {};
  const ownBranch = (b: string) => (own.branches || []).some((p) => b.startsWith(p));
  const ownWt = (w: string) => !!own.worktrees && w.startsWith(own.worktrees);
  const s = a.start;
  for (const [b, sha] of Object.entries(s.branches || {}))
    if (!ownBranch(b) && branches[b] !== sha)
      errors.push(
        `the branch ${b} ${branches[b] ? `moved from ${sha} to ${branches[b]}` : "was deleted"}`,
      );
  for (const b of Object.keys(branches))
    if (!ownBranch(b) && !(b in (s.branches || {})))
      errors.push(`the branch ${b} was made outside the run`);
  for (const w of s.worktrees || [])
    if (!ownWt(w) && !worktrees.includes(w)) errors.push(`the worktree ${w} was removed`);
  for (const w of worktrees)
    if (!ownWt(w) && !(s.worktrees || []).includes(w))
      errors.push(`the worktree ${w} was made outside the run`);
  if (remote !== s.remote) errors.push("git ls-remote origin differs from the start of the run");
  out({});
}

/**
 * Points a PR branch at sha. sha must be a commit (the HEAD of the worktree when atHead), below its
 * ancestor, and the commits below..sha exactly the units' commits in order by subject, passing over
 * a commit that only adds a standard submodule. Only then makes the branch, or moves it, to sha.
 *
 * @returns never, since it prints and exits
 */
function point(): never {
  const sha = tryGit("rev-parse", "--verify", `${a.sha}^{commit}`);
  const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
  if (!sha) errors.push(`${a.sha} is not a commit`);
  if (!below) errors.push(`the branch below ${a.below} is not a commit`);
  if (!sha || !below) out({ branch });
  if (a.atHead) {
    const head = git("rev-parse", "HEAD");
    if (head !== sha) errors.push(`${a.sha} is ${sha}, but the head of the lane is ${head}`);
  }
  try {
    git("merge-base", "--is-ancestor", below, sha);
  } catch {
    errors.push(
      `${a.below} (${below}) is not an ancestor of ${sha}, so the branch would not stack on the one below`,
    );
  }
  const range = (tryGit("log", "--reverse", "--format=%H%x09%s", `${below}..${sha}`) || "")
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) }))
    .filter((c) => !filesOf(c.sha).every(standardsOnly));
  const want = (a.units || []).map((u) => u.subject);
  const have = range.map((c) => c.subject);
  if (JSON.stringify(want) !== JSON.stringify(have))
    errors.push(
      `the commits ${a.below}..${sha} are not the commits of the PR's units in order: expected ${JSON.stringify((a.units || []).map((u) => `${u.unit}: ${u.subject}`))}, found ${JSON.stringify(range.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`,
    );
  if (errors.length) out({ branch, sha });
  const old = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
  if (old !== sha) git("branch", "-f", branch!, sha);
  const now = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
  if (now !== sha) errors.push(`${branch} is ${now} after the branch command, not ${sha}`);
  out({ branch, sha, ...(old && old !== sha ? { movedFrom: old } : {}) });
}

if (mode === "record") record();
else if (mode === "remap") remap();
else if (mode === "history") history();
else if (mode === "guard") guard();
else point();
