// The commit record of a unit and the PR branches of a run with one lane. Reads one JSON object on stdin, prints one
// JSON line {"ok": bool, ..., "errors": [...]}.
// usage: node unit-commit.mjs record <worktree>   stdin {"parent": rev, "files": [paths of the unit], "changed": [paths
//   the implementer reported]}
//   checks that HEAD is one commit on parent, not a fixup, touches a path of the unit (a listed directory counts), that
//   the worktree is clean and that every path that HEAD deletes (git diff --diff-filter=D) is under files or changed (a
//   deleted path outside them is a truncated tree: "truncated": true); prints sha, subject and files of HEAD.
// usage: node unit-commit.mjs remap <worktree>   stdin {"below": rev, "head": rev (default HEAD), "units": [{"unit", "old",
//   "new"}]}
//   after a join or a rebase: checks that below..head is exactly the new commits in order, that each new commit has the
//   subject of its old one and changes the file count of the tree as much as the old one did. Without "new" (after a fold
//   rewrote them) the new commits are below..head in order, and only the subjects are compared. Prints the units with
//   their new shas and below as a sha.
// usage: node unit-commit.mjs history <worktree>   stdin {"base": rev, "head": rev, "subjects": [recorded subjects],
//   "standardsPaths": [paths of the project]}
//   checks that HEAD is the recorded head and that every commit of base..HEAD has a recorded subject (a commit that
//   only adds a standard submodule, touching only .gitmodules and the standardsPaths, is passed over).
// usage: node unit-commit.mjs guard <repository>   stdin {"own": {"branches": [prefixes], "worktrees": prefix},
//   "start": snapshot}
//   without start prints the snapshot (branches with their shas, worktrees, a hash of git ls-remote origin); with it,
//   checks that no branch or worktree outside the run's own was made, moved or removed and that the remote is unchanged.
// usage: node unit-commit.mjs point <worktree> <branch>   stdin {"sha": rev, "below": rev, "atHead": bool,
//   "units": [{"unit", "subject"}], "standardsPaths": [paths of the project]}
//   checks that sha is a commit (HEAD of the worktree when atHead), that below is its ancestor and that the commits
//   below..sha are exactly the units' commits in order (by subject; a commit that only adds a standard submodule is
//   passed over, as in history); only then makes the branch, or moves it, to sha.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const [mode, wt, branch] = process.argv.slice(2);
const errors = [];
const out = (o) => {
  console.log(JSON.stringify({ ok: errors.length === 0, ...o, errors }));
  process.exit(errors.length ? 1 : 0);
};
const git = (...a) =>
  execFileSync("git", ["-C", wt, ...a], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
const tryGit = (...a) => {
  try {
    return git(...a);
  } catch {
    return null;
  }
};
const countOf = (rev) =>
  git("ls-tree", "-r", "--name-only", rev).split("\n").filter(Boolean).length;
const under = (list) => (f) =>
  list.some((p) => f === p || f.startsWith(String(p).replace(/\/$/, "") + "/"));
const standardsOnly = (f) => f === ".gitmodules" || under(a.standardsPaths || [])(f);
const filesOf = (sha) =>
  git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha)
    .split("\n")
    .filter(Boolean);

let input = "";
for await (const chunk of process.stdin) input += chunk;
let a;
try {
  a = JSON.parse(input);
} catch (e) {
  errors.push(`the input is not JSON: ${e.message}`);
  out({});
}
if (
  !wt ||
  !["record", "point", "remap", "history", "guard"].includes(mode) ||
  (mode === "point" && !branch)
) {
  errors.push(
    "usage: record|remap|history <worktree> | point <worktree> <branch> | guard <repository>",
  );
  out({});
}

if (mode === "record") {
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
  // a commit made from a truncated index deletes paths that nobody deleted; a file count misses one that another file
  // of the commit makes up for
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

const commitsOf = (from, to) =>
  (tryGit("log", "--reverse", "--format=%H%x09%s", `${from}..${to}`) || "")
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) }));

if (mode === "remap") {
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
    const delta = (c) =>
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

if (mode === "history") {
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

if (mode === "guard") {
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
  const ownBranch = (b) => (own.branches || []).some((p) => b.startsWith(p));
  const ownWt = (w) => !!own.worktrees && w.startsWith(own.worktrees);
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

// point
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
if (old !== sha) git("branch", "-f", branch, sha);
const now = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
if (now !== sha) errors.push(`${branch} is ${now} after the branch command, not ${sha}`);
out({ branch, sha, ...(old && old !== sha ? { movedFrom: old } : {}) });
