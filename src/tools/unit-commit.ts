/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Records the commit of a unit and points the PR branches of a run with one lane. Reads one
 * {@link Input} on stdin and prints one JSON line {"ok": bool, ..., "errors": [...]}.
 *
 * The commit of a unit carries the trailer `Round-Unit: <id>`, which names it whatever its subject
 * becomes. `record` adds it, `remap` and `point` find the units by it (and put it back where a fold
 * rewrote a message without it), and `strip` takes it out at the end of the round.
 *
 * usage:
 *   node unit-commit.mjs record <worktree>
 *   node unit-commit.mjs remap <worktree>
 *   node unit-commit.mjs history <worktree>
 *   node unit-commit.mjs guard <repository>
 *   node unit-commit.mjs point <worktree> <branch>
 *   node unit-commit.mjs strip <worktree> <branch>
 *   node unit-commit.mjs verify <worktree> <branch>
 *   node unit-commit.mjs fixup <worktree>
 *   node unit-commit.mjs settle <worktree>
 *   node unit-commit.mjs commit <worktree>
 *   node unit-commit.mjs batch <worktree>
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

/** The branches, the worktrees and a hash of the remote of a repository. */
interface Snapshot {
  /** The sha of each branch. */
  branches: Record<string, string>;
  worktrees: string[];
  /** A hash of `git ls-remote origin`, of the protected branches and those of the run. */
  remote: string;
}

/** A unit whose commit moves or is pointed at. */
interface UnitCommit {
  unit: string;
  /** The commit before a join, a rebase or a fold. */
  old?: string;
  /** The commit after it, missing when a fold rewrote the commits. */
  new?: string;
  /** The subject of the commit, which names a commit without the trailer. */
  subject?: string;
}

/** The input on stdin, with the fields of every mode. */
interface Input {
  /** point, strip and verify: the branch, when the arguments do not carry it. */
  branch?: string;
  /** record: the unit. */
  unit?: string;
  /** history and verify: the units that have a commit. */
  known?: string[];
  /** verify: the units of other lines whose commits the line must hold. */
  contains?: UnitCommit[];
  /** fixup and settle: the commits of the range that get another message. */
  messages?: { commit: string; message: string }[];
  /** verify: the unit whose commit is HEAD, empty when the line has none of its own. */
  tip?: string;
  /** point and strip: the branches that move with a rewritten commit, a name or a prefix with "/". */
  branches?: string[];
  /** point: whether a fold may have rewritten the commits since they were recorded. */
  folded?: boolean;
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
  /** guard: the names of the branches that no agent may move, `*` for any text. */
  protect?: string[];
  /** fixup: the changes of a fixer by the commit that each belongs to. */
  changes?: { commit: string; paths: string[] }[];
  /** fixup and settle: the reference that keeps the head before the fixups. */
  backup?: string;
  /** commit: the full message that the implementer wrote, without the trailers. */
  message?: string;
  /** commit: the trailers to add besides the one of the unit. */
  trailers?: string[];
  /** commit: the paths outside the files of the unit that the implementer declared. */
  outside?: string[];
  /** batch: the units of the batch in order, with their files and the paths they reported. */
  batch?: { unit: string; files: string[]; changed: string[] }[];
  /** guard: the snapshot taken at the start of the run. */
  start?: Snapshot;
  /** point: the commit to point the branch at. */
  sha?: string;
  /** point: whether sha must be the HEAD of the worktree. */
  atHead?: boolean;
}

let [mode, wt, branch] = process.argv.slice(2);
const errors: string[] = [];
/**
 * The fields that the runner must copy, by the mode: they are printed empty when there is nothing
 * to say, so the runner is never left to make a value up.
 */
const EMPTY: Record<string, object> = {
  record: { sha: "", subject: "" },
  remap: { units: [], below: "" },
  batch: { sha: "", units: [] },
  verify: { head: "", below: "", holds: [], units: [] },
  point: { sha: "", units: [] },
  commit: { sha: "", message: "", headMoved: false },
  strip: { moved: {} },
};
const out: (o: object) => never = (o) => {
  console.log(JSON.stringify({ ok: errors.length === 0, ...EMPTY[mode ?? ""], ...o, errors }));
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
// the branch may come in the input, and a runner may quote "<worktree> <branch>" as one argument
if (wt && !branch && wt.includes(" ")) {
  const [w = "", b = ""] = wt.split(" ", 2);
  [wt, branch] = [w, b];
}
branch ||= a!.branch ?? "";
if (
  !wt ||
  ![
    "record",
    "point",
    "remap",
    "history",
    "guard",
    "strip",
    "verify",
    "fixup",
    "settle",
    "commit",
    "batch",
  ].includes(mode ?? "") ||
  (["point", "strip", "verify"].includes(mode!) && !branch)
) {
  errors.push(
    "usage: record|remap|history <worktree> | point|strip|verify <worktree> <branch> | guard <repository>",
  );
  out({});
}

/** The trailer that names the unit of a commit. */
const MARK = "Round-Unit";
const unitOf = (sha: string) =>
  git("log", "-1", `--format=%(trailers:key=${MARK},valueonly,separator=%x2C)`, sha).trim() || null;
const subjectOf = (sha: string) => git("log", "-1", "--format=%s", sha);
/** The message without the trailer of a unit, and without a paragraph that held nothing else. */
const unmarked = (message: string) =>
  message.includes(`${MARK}: `)
    ? message
        .split(/\n{2,}/)
        .map((p) =>
          p
            .split("\n")
            .filter((l) => !l.startsWith(`${MARK}: `))
            .join("\n"),
        )
        .filter((p) => p.trim())
        .join("\n\n")
        .trimEnd()
    : message;
/** The message with the trailer of a unit in one block with its other trailers. */
const marked = (message: string, unit: string) =>
  execFileSync(
    "git",
    ["-C", wt!, "interpret-trailers", "--no-divider", "--trailer", `${MARK}: ${unit}`],
    { input: `${unmarked(message)}\n`, encoding: "utf8" },
  ).trimEnd();

/**
 * Whether a commit is the one of a unit. Its trailer says so. Without one it has the recorded
 * subject, or, after a fold, changes a path that the old commit changed under a subject that is not
 * the one of another unit.
 */
const standsFor = (
  sha: string,
  unit: string,
  subject: string | undefined,
  folded: { old: string | null; others: (string | undefined)[] } | null,
) => {
  const mark = unitOf(sha);
  if (mark !== null) return mark === unit;
  const now = subjectOf(sha);
  if (now === subject) return true;
  return (
    !!folded?.old &&
    !folded.others.includes(now) &&
    filesOf(sha).some((f) => filesOf(folded.old!).includes(f))
  );
};

/**
 * Writes the commits of below..head again with other messages, each with its tree and its author,
 * and moves the checked out head and the given branches to the new commits. The files do not change.
 *
 * @returns the new commit of each commit that was written again
 */
const rewrite = (
  below: string,
  head: string,
  change: (sha: string, message: string) => string,
  branches: string[] = [],
) => {
  const moved = new Map<string, string>();
  const sign = tryGit("config", "--bool", "commit.gpgsign") === "true" ? ["-S"] : [];
  const list = git("rev-list", "--reverse", "--topo-order", "--parents", `${below}..${head}`);
  for (const line of list.split("\n").filter(Boolean)) {
    const [sha = "", ...parents] = line.split(" ");
    const message = git("log", "-1", "--format=%B", sha);
    const next = change(sha, message);
    const onto = parents.map((p) => moved.get(p) ?? p);
    if (next === message && onto.every((p, i) => p === parents[i])) continue;
    const [name, email, date] = git("log", "-1", "--format=%an%x00%ae%x00%aD", sha).split("\0");
    const written = execFileSync(
      "git",
      ["-C", wt!, "commit-tree", ...sign, `${sha}^{tree}`, ...onto.flatMap((p) => ["-p", p])],
      {
        input: `${next}\n`,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: name,
          GIT_AUTHOR_EMAIL: email,
          GIT_AUTHOR_DATE: date,
        },
      },
    );
    moved.set(sha, written.trim());
  }
  if (!moved.size) return moved;
  const at = git("rev-parse", "HEAD");
  const current = tryGit("symbolic-ref", "-q", "HEAD");
  const mine = (b: string) => branches.some((p) => (p.endsWith("/") ? b.startsWith(p) : b === p));
  for (const line of git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").split(
    "\n",
  )) {
    const [ref = "", sha = ""] = line.split(" ");
    const to = moved.get(sha);
    if (to && (ref === current || mine(ref.slice("refs/heads/".length))))
      git("update-ref", ref, to, sha);
  }
  if (current === null && moved.has(at))
    git("update-ref", "--no-deref", "HEAD", moved.get(at)!, at);
  return moved;
};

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
  let at: string = sha;
  // also a trailer that the committer put apart from the others is moved to them
  if (!errors.length && a.unit)
    at = rewrite(parent, sha, (c, m) => (c === sha ? marked(m, a.unit!) : m)).get(sha) ?? sha;
  out({ sha: at, subject, files, ...(lost.length ? { truncated: true, lost } : {}) });
}

const commitsOf = (from: string | undefined, to: string) =>
  (tryGit("log", "--reverse", "--format=%H%x09%s", `${from}..${to}`) || "")
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) }));

/**
 * Maps the units to their commits after a join or a rebase. below..head must be exactly the new
 * commits in order, and each new commit is the one of its unit and changes the file count of the
 * tree as much as the old one did. Without "new" a fold rewrote the commits: the new commits are
 * below..head in order, and a lost trailer is put back. Prints the units with their new shas, and
 * below as a sha.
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
  const olds = (a.units || []).map((u) => tryGit("log", "-1", "--format=%s", `${u.old}`));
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
    const so = subjectOf(o);
    const sn = subjectOf(n);
    const others = olds.filter((_, j) => j !== i) as string[];
    if (!standsFor(n, u.unit, so, read ? { old: o, others } : null))
      errors.push(
        `${u.unit}: the new commit ${n} has the subject "${sn}"${unitOf(n) ? ` and the unit ${unitOf(n)}` : ""}, the old one "${so}"`,
      );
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
  if (
    !errors.length &&
    units.some((u) => (a.units || []).find((x) => x.unit === u.unit)?.new === undefined)
  ) {
    const of = new Map(units.map((u) => [u.new, u.unit]));
    // the branch that was given moves with its commits, though the worktree may be detached
    const named = tryGit("rev-parse", "--verify", `refs/heads/${a.head}`) ? [a.head!] : [];
    const moved = rewrite(below, head, (sha, m) => (of.has(sha) ? marked(m, of.get(sha)!) : m), [
      ...named,
      ...(a.branches || []),
    ]);
    for (const u of units) u.new = moved.get(u.new) ?? u.new;
  }
  out({ units, below });
}

/**
 * Checks the history of a lane. HEAD must be the recorded head, and every commit of base..HEAD
 * is the one of a unit with a commit, by its trailer or its recorded subject. A commit that only adds a standard submodule, touching only .gitmodules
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
  const known = new Set(a.known || []);
  const stray = commitsOf(a.base, "HEAD").filter(
    (c) =>
      !known.has(unitOf(c.sha) ?? "") &&
      !subjects.has(c.subject) &&
      !filesOf(c.sha).every(standardsOnly),
  );
  if (stray.length)
    errors.push(
      `commits of the lane that no unit record names: ${JSON.stringify(stray.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`,
    );
  out({ head });
}

/**
 * Checks a lane that the recovery role repaired for what the next unit accepts. The worktree must
 * be clean and on the branch, base..HEAD must hold only commits of known units, among them one for
 * each unit of the line (in their order, HEAD for the last of them; with none, HEAD is the head given)
 * and for each unit of contains, and each changes
 * a path that its old commit changed. Prints the new commits of the line's units, the units the
 * line holds, its head and the commit below its own commits.
 *
 * @returns never, since it prints and exits
 */
function verify(): never {
  if (tryGit("symbolic-ref", "-q", "HEAD") !== `refs/heads/${branch}`)
    errors.push(`the worktree is not on ${branch}`);
  const dirty = git("status", "--porcelain");
  if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
  const head = git("rev-parse", "HEAD");
  const log = commitsOf(a.base, "HEAD");
  const known = new Set(a.known || []);
  const holds: string[] = [];
  const found = new Map<string, { sha: string; subject: string }>();
  const wanted = [...(a.units || []), ...(a.contains || [])];
  for (const c of log) {
    const mark = unitOf(c.sha);
    // two units may have one title, so a commit without a trailer takes the one still open
    const stands = wanted.filter((w) => standsFor(c.sha, w.unit, w.subject, null));
    const u =
      (stands.find((w) => !found.has(w.unit)) ?? stands[0])?.unit ??
      (mark !== null && known.has(mark) ? mark : null);
    if (u === null) {
      if (!(a.subjects || []).includes(c.subject) && !filesOf(c.sha).every(standardsOnly))
        errors.push(`${c.sha.slice(0, 8)}: ${c.subject} is a commit that no unit record names`);
      continue;
    }
    if (found.has(u)) errors.push(`the line holds two commits of ${u}`);
    holds.push(u);
    found.set(u, c);
  }
  for (const w of wanted) {
    const c = found.get(w.unit);
    if (!c) {
      errors.push(`the line does not hold the commit of ${w.unit}`);
      continue;
    }
    const old = tryGit("rev-parse", "--verify", `${w.old}^{commit}`);
    const files = old ? filesOf(old) : [];
    if (files.length && !filesOf(c.sha).some((f) => files.includes(f)))
      errors.push(`the commit of ${w.unit} changes none of the paths it changed`);
  }
  const own = (a.units || []).map((u) => u.unit);
  // a fork line holds the lane units up to the one that it forks from, so its head is the commit
  // of the last unit of its own, and it has none when it has no commit of its own
  const tip = a.tip ?? own.at(-1) ?? "";
  if (tip && found.get(tip) && found.get(tip)!.sha !== head)
    errors.push(`the head of the line is not the commit of ${tip}`);
  const places = own.flatMap((u) => (found.has(u) ? [log.indexOf(found.get(u)!)] : []));
  if (places.some((p, i) => i > 0 && p < places[i - 1]!))
    errors.push("the commits of the line are not in the order of their units");
  // a line with no commit of its own stays at the recorded head, or ends in one it was to bring in
  const brought = (a.contains || []).some((c) => found.get(c.unit)?.sha === head);
  if (!tip && !brought && a.head && head !== tryGit("rev-parse", "--verify", `${a.head}^{commit}`))
    errors.push(`the head is not the recorded ${a.head}`);
  const first = own.length ? found.get(own[0]!) : undefined;
  out({
    head,
    below: first ? tryGit("rev-parse", "--verify", `${first.sha}^`) : head,
    holds: [...new Set(holds)],
    units: own.flatMap((u) => {
      const c = found.get(u);
      return c ? [{ unit: u, new: c.sha, subject: c.subject }] : [];
    }),
  });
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
  const own = a.own || {};
  const ownBranch = (b: string) => (own.branches || []).some((p) => b.startsWith(p));
  const ownWt = (w: string) => !!own.worktrees && w.startsWith(own.worktrees);
  // The user works in the repository too, so only a branch that no agent may move is watched: the
  // protected ones by their names, and the branches of the run, which only the run moves.
  const protects = (a.protect || []).map(
    (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`),
  );
  const isProtected = (b: string) => protects.some((re) => re.test(b));
  const watched = (b: string) => isProtected(b) || ownBranch(b);
  // the remote is watched by those branches only: a push of any other branch is not the run's
  const remoteLines = (tryGit("ls-remote", "origin") ?? "(no remote)")
    .split("\n")
    .filter((l) => !l.includes("\t") || watched(l.split("\t")[1]!.replace(/^refs\/heads\//, "")))
    .filter((l) => !l.includes("\t") || l.split("\t")[1]!.startsWith("refs/heads/"));
  const remote = createHash("sha256").update(remoteLines.join("\n")).digest("hex");
  const now = { branches, worktrees, remote };
  if (!a.start) out({ snapshot: now });
  const s = a.start;
  for (const [b, sha] of Object.entries(s.branches || {}))
    if (isProtected(b) && !ownBranch(b) && branches[b] !== sha)
      errors.push(
        `the protected branch ${b} ${branches[b] ? `moved from ${sha} to ${branches[b]}` : "was deleted"}`,
      );
  // a worktree that was there at the start and is gone: the run does not remove other worktrees
  for (const w of s.worktrees || [])
    if (!ownWt(w) && !worktrees.includes(w)) errors.push(`the worktree ${w} was removed`);
  if (remote !== s.remote)
    errors.push(
      "a protected branch or a branch of the run differs on origin from the start of the run",
    );
  out({});
}

/**
 * Points a PR branch at sha. sha must be a commit (the HEAD of the worktree when atHead), below its
 * ancestor, and the commits below..sha exactly the units' commits in order, passing over a commit
 * that only adds a standard submodule. After a fold (`folded`) a lost trailer is put back. Only
 * then makes the branch, or moves it, to sha, and prints the units with their commits.
 *
 * @returns never, since it prints and exits
 */
function point(): never {
  let sha = tryGit("rev-parse", "--verify", `${a.sha}^{commit}`);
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
  let range = commitsOf(below, sha).filter((c) => !filesOf(c.sha).every(standardsOnly));
  const units = a.units || [];
  const want = units.map((u) => u.subject);
  const same =
    units.length === range.length &&
    range.every((c, i) =>
      standsFor(
        c.sha,
        units[i]!.unit,
        want[i],
        a.folded
          ? {
              old: tryGit("rev-parse", "--verify", `${units[i]!.old}^{commit}`),
              others: want.filter((_, j) => j !== i),
            }
          : null,
      ),
    );
  if (!same)
    errors.push(
      `the commits ${a.below}..${sha} are not the commits of the PR's units in order: expected ${JSON.stringify((a.units || []).map((u) => `${u.unit}: ${u.subject}`))}, found ${JSON.stringify(range.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`,
    );
  if (errors.length) out({ branch, sha });
  if (a.folded && range.some((c) => unitOf(c.sha) === null)) {
    const of = new Map(range.map((c, i) => [c.sha, units[i]!.unit]));
    // the commits above sha move with it: the whole review points the branches below its head
    const head = git("rev-parse", "HEAD");
    const top = tryGit("merge-base", "--is-ancestor", sha, head) === null ? sha : head;
    const moved = rewrite(
      below,
      top,
      (c, m) => (of.has(c) ? marked(m, of.get(c)!) : m),
      a.branches,
    );
    sha = moved.get(sha) ?? sha;
    range = range.map((c) => ({ ...c, sha: moved.get(c.sha) ?? c.sha }));
  }
  const old = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
  if (old !== sha) git("branch", "-f", branch!, sha);
  const now = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
  if (now !== sha) errors.push(`${branch} is ${now} after the branch command, not ${sha}`);
  out({
    branch,
    sha,
    units: units.map((u, i) => ({ unit: u.unit, new: range[i]!.sha, subject: range[i]!.subject })),
    ...(old && old !== sha ? { movedFrom: old } : {}),
  });
}

/**
 * Takes the trailers of the units out of the commits below..branch, at the end of the round, and
 * moves the given branches along. A commit that a remote branch holds is not written again. Prints
 * the new commit of each commit that changed.
 */
function strip(): never {
  const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
  const head = tryGit("rev-parse", "--verify", `${branch}^{commit}`);
  if (!below || !head) {
    errors.push(`${!below ? a.below : branch} is not a commit`);
    out({});
  }
  const [first] = commitsOf(below, head);
  if (first && git("for-each-ref", "--contains", first.sha, "refs/remotes"))
    errors.push(`${first.sha} is on a remote branch, so the commits are not written again`);
  if (errors.length) out({});
  const moved = rewrite(below, head, (_, m) => unmarked(m), [branch!, ...(a.branches || [])]);
  out({ moved: Object.fromEntries(moved) });
}

/** The changed paths of the worktree: those that git tracks, and the new files. */
function changedPaths() {
  const raw = execFileSync(
    "git",
    [
      "-C",
      wt!,
      "status",
      "--porcelain=v1",
      "-z",
      "--no-renames",
      "--ignore-submodules=all",
      "--untracked-files=all",
    ],
    { encoding: "utf8" },
  );
  const tracked: string[] = [];
  const created: string[] = [];
  const unmerged: string[] = [];
  for (const entry of raw.split("\0").filter(Boolean)) {
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    if (code === "??") created.push(file);
    else if (/U/.test(code) || code === "AA" || code === "DD") unmerged.push(file);
    else tracked.push(file);
  }
  return { tracked, created, unmerged };
}

/** git with paths taken literally, for the commands that name a path of the worktree. */
const gitLiteral = (...args: string[]) =>
  execFileSync("git", ["-C", wt!, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_LITERAL_PATHSPECS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();

/**
 * Folds the `fixup!` and `squash!` commits of base..HEAD into their targets. A fold changes no tree:
 * when the result has another one, or the fold conflicts, the head is as it was before the fold.
 *
 * @param base - the commit the range starts from
 * @returns the reason the fold did not hold, or null
 */
function foldRange(base: string): string | null {
  const FIXUP = /^(fixup|squash)! /;
  const left = () =>
    git("log", "--format=%s", `${base}..HEAD`)
      .split("\n")
      .filter((s) => FIXUP.test(s));
  if (!left().length) return null;
  const pre = git("rev-parse", "HEAD");
  const env = { ...process.env, GIT_SEQUENCE_EDITOR: "true", GIT_EDITOR: "true" };
  const rebase = (more: string[]) => {
    try {
      execFileSync("git", ["-C", wt!, "rebase", "-i", "--autosquash", ...more, base], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return null;
    } catch (e) {
      tryGit("rebase", "--abort");
      return String((e as { stderr?: Buffer }).stderr ?? e).trim();
    }
  };
  let failed = rebase([]);
  // a rebase on commits that already sit on the base may skip the todo list: do it again
  if (!failed && left().length) failed = rebase(["--force-rebase"]);
  if (!failed && left().length) failed = "a fixup commit is left after the fold";
  if (failed) {
    tryGit("reset", "--hard", pre);
    return `the fold conflicts or stalls: ${failed.split("\n").slice(-3).join(" ")}`;
  }
  if (git("rev-parse", "HEAD^{tree}") !== git("rev-parse", `${pre}^{tree}`)) {
    git("reset", "--hard", pre);
    return "the fold changed the tree, so the head is as it was before the fold";
  }
  return null;
}

/**
 * Writes the new messages of commits of base..HEAD. A commit keeps its trailers, so those that the
 * new message carries are left out.
 *
 * @returns the new commit of each commit that was written again
 */
function reword(base: string): Map<string, string> {
  const range = git("rev-list", `${base}..HEAD`).split("\n").filter(Boolean);
  const next = new Map<string, string>();
  for (const m of a.messages ?? []) {
    const sha = tryGit("rev-parse", "--verify", `${m.commit}^{commit}`);
    if (!sha || !range.includes(sha)) {
      errors.push(`${m.commit} is not in the range, so its message stays`);
      continue;
    }
    const parts = m.message.trim().split(/\n{2,}/);
    const last = parts.at(-1)!.split("\n");
    if (parts.length > 1 && last.every((l) => /^[A-Za-z][A-Za-z-]*: /.test(l))) parts.pop();
    const kept = git("log", "-1", "--format=%(trailers:only)", sha).trim();
    next.set(sha, [parts.join("\n\n"), kept].filter(Boolean).join("\n\n"));
  }
  if (errors.length || !next.size) return new Map();
  return rewrite(base, "HEAD", (sha, m) => next.get(sha) ?? m);
}

/**
 * Puts the changes of the worktree into the commits of base..HEAD that they belong to, as `fixup!`
 * commits, and folds them. A path that an entry names goes to that commit (the commit that touched
 * the path last when the commit is outside the range); a changed path that nothing names goes to
 * the commit that touched it last (the head commit when none did). A new file that nothing names,
 * and a path that two entries claim, need a decision: nothing is committed then.
 *
 * @returns never, since it prints and exits
 */
function settle(): never {
  const base = tryGit("rev-parse", "--verify", `${a.base}^{commit}`);
  if (!base) {
    errors.push(`the base ${a.base} is not a commit`);
    out({});
  }
  if (tryGit("merge-base", "--is-ancestor", base!, "HEAD") === null) {
    errors.push(`${a.base} is not an ancestor of HEAD`);
    out({});
  }
  if (a.backup) git("update-ref", a.backup, "HEAD");
  const reworded = reword(base!);
  if (errors.length) out({});
  const range = git("rev-list", "--reverse", `${base}..HEAD`).split("\n").filter(Boolean);
  const dirty = changedPaths();
  if (dirty.unmerged.length) errors.push(`unmerged paths: ${dirty.unmerged.join(", ")}`);
  const entries = a.changes ?? [];
  const named = new Map<string, string>();
  const notes: string[] = [];
  const lastTouch = (p: string) =>
    gitLiteral("log", "-1", "--format=%H", `${base}..HEAD`, "--", p) || null;
  for (const e of entries) {
    const old = tryGit("rev-parse", "--verify", `${e.commit}^{commit}`);
    const sha = old ? (reworded.get(old) ?? old) : null;
    for (const p of e.paths) {
      const target = sha && range.includes(sha) ? sha : (lastTouch(p) ?? range.at(-1));
      if (target !== sha)
        notes.push(`${p}: ${e.commit} is outside the range, so ${String(target).slice(0, 8)}`);
      if (named.has(p) && named.get(p) !== target) errors.push(`${p} is claimed by two commits`);
      if (target) named.set(p, target);
    }
  }
  const touched = [...dirty.tracked, ...dirty.created];
  for (const p of dirty.created)
    if (!named.has(p)) errors.push(`${p} is a new file that no commit is named for`);
  const groups = new Map<string, string[]>();
  for (const p of touched) {
    const target = named.get(p) ?? lastTouch(p) ?? range.at(-1);
    if (!target) {
      errors.push(`${p} has no commit of the range to go into`);
      continue;
    }
    groups.set(target, [...(groups.get(target) ?? []), p]);
  }
  if (errors.length) out({});
  for (const [target, paths] of groups) {
    gitLiteral("add", "-A", "--", ...paths);
    if (tryGit("diff", "--cached", "--quiet") !== null) continue;
    try {
      gitLiteral("commit", "-q", `--fixup=${target}`);
    } catch (e) {
      errors.push(
        `the fixup of ${target.slice(0, 8)} failed: ${String((e as { stderr?: Buffer }).stderr ?? e).trim()}`,
      );
      out({ detail: notes });
    }
  }
  const failed = foldRange(base!);
  if (failed) errors.push(failed);
  // the formatters ran before this tool, in the same command, and a failure is for an agent to see
  const formatExit = process.env["FORMAT_EXIT"];
  if (formatExit && formatExit !== "0")
    errors.push(`the formatters failed with exit ${formatExit}`);
  const left = changedPaths();
  if (!failed && (left.tracked.length || left.created.length))
    errors.push(`paths are left: ${[...left.tracked, ...left.created].join(", ")}`);
  out({ folded: groups.size > 0, head: git("rev-parse", "HEAD"), detail: notes });
}

/**
 * Makes the commit of a unit: the paths that the implementer reported and declared go into one
 * commit with the message that it wrote, the trailers added. A changed path that nobody reported,
 * or no change in the reported paths, needs a decision: nothing is committed then. A commit that
 * the implementer made itself is taken back and made again. An earlier run's commit of the unit is
 * returned as it is.
 *
 * @returns never, since it prints and exits
 */
function commit(): never {
  const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
  const message = String(a.message ?? "").trim();
  if (!parent) errors.push(`the head before the unit ${a.parent} is not a commit`);
  if (!a.unit) errors.push("no unit is named");
  if (!message) errors.push("the message is empty");
  if (/^(fixup|squash)! /.test(message))
    errors.push(`the title is a fixup: ${message.split("\n")[0]}`);
  if (errors.length) out({});
  const head = git("rev-parse", "HEAD");
  if (head !== parent && tryGit("rev-parse", "HEAD^") === parent && unitOf(head) === a.unit)
    out({
      sha: head,
      message: git("log", "-1", "--format=%B", head),
      headMoved: false,
      undeclared: [],
    });
  let headMoved = false;
  if (head !== parent) {
    if (tryGit("merge-base", "--is-ancestor", parent!, "HEAD") === null) {
      errors.push(`HEAD is not on the head before the unit ${parent}`);
      out({});
    }
    // the implementer committed: its changes are staged again and made into one commit here
    git("reset", "--soft", parent!);
    headMoved = true;
  }
  const refuse = (why: string, more: object = {}): never => {
    if (headMoved) git("reset", "--soft", head);
    errors.push(why);
    return out({ headMoved, ...more });
  };
  const now = changedPaths();
  if (now.unmerged.length) refuse(`unmerged paths: ${now.unmerged.join(", ")}`);
  const reported = [...(a.changed ?? []), ...(a.outside ?? [])];
  const under = (f: string) =>
    reported.some((p) => f === p || f.startsWith(`${p.replace(/\/$/, "")}/`));
  const all = [...now.tracked, ...now.created];
  const mine = all.filter(under);
  const undeclared = all.filter((f) => !under(f));
  if (!mine.length)
    refuse(`none of the reported paths has a change: ${JSON.stringify(reported)}`, { undeclared });
  if (undeclared.length)
    refuse(`changed paths that nobody reported: ${undeclared.join(", ")}`, { undeclared });
  gitLiteral("add", "-A", "--", ...mine);
  const full = execFileSync(
    "git",
    [
      "-C",
      wt!,
      "interpret-trailers",
      "--no-divider",
      ...(a.trailers ?? []).flatMap((t) => ["--trailer", t]),
      "--trailer",
      `${MARK}: ${a.unit}`,
    ],
    { input: `${unmarked(message)}\n`, encoding: "utf8" },
  ).trimEnd();
  try {
    execFileSync("git", ["-C", wt!, "commit", "-q", "-F", "-"], {
      input: `${full}\n`,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e) {
    git("reset", "-q");
    refuse(`the commit failed: ${String((e as { stderr?: string }).stderr ?? e).trim()}`);
  }
  out({ sha: git("rev-parse", "HEAD"), message: full, headMoved, undeclared: [] });
}

/**
 * Checks the commits of a batch, which one implementer made one after the other: parent..HEAD holds
 * one commit for each unit, in a row and in order, each with the check of `record` (no fixup, one of
 * its files touched, no path deleted outside its files and what it reported), and the worktree is
 * clean. A commit without the trailer of its unit gets it. Prints the units with their commits.
 *
 * @returns never, since it prints and exits
 */
function batch(): never {
  const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
  if (!parent) {
    errors.push(`the head before the batch ${a.parent} is not a commit`);
    out({});
  }
  const units = a.batch ?? [];
  const log = git("rev-list", "--reverse", "--parents", `${parent}..HEAD`)
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(" "));
  if (log.length !== units.length)
    errors.push(
      `${a.parent}..HEAD holds ${log.length} commits, the batch has ${units.length} units`,
    );
  let truncated = false;
  let before = parent!;
  for (const [i, line] of log.entries()) {
    const [sha = "", ...parents] = line;
    const u = units[i];
    if (!u) break;
    if (parents.length !== 1 || parents[0] !== before)
      errors.push(`the commit ${sha.slice(0, 8)} of ${u.unit} does not follow the one before it`);
    const subject = subjectOf(sha);
    if (/^(fixup|squash)! /.test(subject))
      errors.push(`${u.unit}: ${sha.slice(0, 8)} is a fixup commit: ${subject}`);
    const mark = unitOf(sha);
    if (mark !== null && mark !== u.unit)
      errors.push(
        `the commit ${sha.slice(0, 8)} is expected to be that of ${u.unit}, but it names ${mark}`,
      );
    const files = filesOf(sha);
    if (u.files.length && !files.some(under(u.files)))
      errors.push(
        `${u.unit} touches none of its files ${JSON.stringify(u.files)} (it touches ${JSON.stringify(files)})`,
      );
    const declared = under([...u.files, ...u.changed]);
    const lost = git("diff", "--diff-filter=D", "--name-only", before, sha)
      .split("\n")
      .filter(Boolean)
      .filter((f) => !declared(f));
    if (lost.length) {
      truncated = true;
      errors.push(
        `${u.unit} deletes ${lost.length} paths outside its files and the reported paths: ${JSON.stringify(lost.slice(0, 20))}`,
      );
    }
    before = sha;
  }
  const dirty = git("status", "--porcelain");
  if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
  if (errors.length) out(truncated ? { truncated } : {});
  // a commit without the trailer of its unit gets it
  const of = new Map(log.map((l, i) => [l[0]!, units[i]!.unit]));
  const moved = rewrite(parent!, "HEAD", (sha, m) =>
    unitOf(sha) === null && of.has(sha) ? marked(m, of.get(sha)!) : m,
  );
  const shas = log.map((l) => moved.get(l[0]!) ?? l[0]!);
  out({
    sha: shas.at(-1) ?? parent,
    units: units.map((u, i) => ({ unit: u.unit, new: shas[i]!, subject: subjectOf(shas[i]!) })),
  });
}

if (mode === "record") record();
else if (mode === "remap") remap();
else if (mode === "history") history();
else if (mode === "guard") guard();
else if (mode === "strip") strip();
else if (mode === "verify") verify();
else if (mode === "fixup" || mode === "settle") settle();
else if (mode === "commit") commit();
else if (mode === "batch") batch();
else point();
