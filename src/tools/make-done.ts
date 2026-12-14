/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Builds the `done` input of the implementation round from what an earlier run left: the journals
 * of its runs, which tell the step each unit reached (a unit short of its last step carries `at`),
 * and the lane branches, which tell the commit each of them holds now. It also lists the PRs whose
 * branch an earlier run moved after their stage (`donePrs`), and, for each line, the units of other
 * lanes that its commits already hold (`covered`), so a resume does not integrate them again; the
 * fork lines that exist (`madeLines`), so the last cleanup removes them; and the commit each lane
 * sits on below its own commits (`baseOf`). It writes nothing and changes no branch.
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
  /** The batch of its lane that one implementer builds in a row. */
  batch?: string;
  /** The paths the unit may change. */
  files?: string[];
}

/** One entry of the `done` input. */
interface Done {
  lane: string;
  sha: string;
  extra: string;
  subject: string;
  at?: "review" | "checks" | "record";
}

interface DonePr {
  commits: { unit: string; sha: string; message: string }[];
}

/** A commit of a lane branch. */
interface Commit {
  sha: string;
  subject: string;
  /** The unit that its trailer names, null for a commit without one. */
  unit: string | null;
}

/** The commits that follow the last finished unit of a lane branch. */
interface Unfinished {
  lane: string;
  branch: string;
  /** The last commit of a finished unit, or the base when none is. */
  after: string;
  /** The commits above it, oldest first: a unit that was committed but did not finish, or others. */
  commits: Pick<Commit, "sha" | "subject">[];
}

/** What the tool prints. */
interface Report {
  /** The `done` input. */
  done: Record<string, Done>;
  donePrs: Record<string, DonePr>;
  /**
   * The units of other lanes whose commits a line holds below its own, by line (a lane, or a lane
   * and a fork branch as `<lane>+<branch>`). A unit is held when its commit is an ancestor of the
   * head of the line, the line has a commit with its subject (a commit picked from another lane
   * is a copy with another sha), or the line is on the branch of the unit's PR (a PR stage may have
   * rewritten the commit, its subject too).
   */
  covered: Record<string, string[]>;
  /** The fork lines whose finished units are on their lane: their join ran. */
  joined: string[];
  /** The fork lines whose branch exists: the round removes the lines it made, at its end. */
  madeLines: string[];
  /**
   * The commit a lane sits on below its own commits (the parent of its first finished unit, or its
   * head when none is finished), where it is not the base branch: the lane was rebased onto other
   * lanes, and its history is checked from there.
   */
  baseOf: Record<string, string>;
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

const table = JSON.parse(await readFile(unitsFile, "utf8")) as {
  version: string;
  units: Unit[];
  prs?: { id: string; branch: string; units: string[] }[];
};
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

/** A unit with its commit: finished (recorded and cleaned), or short of a step (`at`). */
const finished = new Map<string, { subject: string; at?: Done["at"] }>();
const labelsOf = [...results.keys()];
/**
 * The result of a step that may have run again after a recovery (`<label> again`, `<label> again
 * 2`): the last one that the journal holds.
 */
const lastResult = (label: string) => {
  const own = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( again( \\d+)?)?$`);
  let found: unknown;
  for (const [k, v] of results) if (own.test(k)) found = v;
  return found;
};
for (const u of table.units) {
  if (u.kind !== "commit") continue;
  const rec = lastResult(`record ${u.id}`) as { ok?: boolean; subject?: string } | undefined;
  const clean = results.get(`clean ${u.id}`) as { ok?: boolean; stop?: boolean } | undefined;
  if (rec?.ok && rec.subject) {
    finished.set(
      u.id,
      clean?.ok && !clean.stop ? { subject: rec.subject } : { subject: rec.subject, at: "record" },
    );
    continue;
  }
  const made = results.get(`commit ${u.id}`) as { ok?: boolean; message?: string } | undefined;
  const subject = made?.ok ? made.message?.split("\n")[0] : undefined;
  if (!subject) continue;
  const tip = results.get(`tip ${u.id}`) as { ok?: boolean } | undefined;
  const checked = labelsOf.some((l) => l.startsWith(`checks ${u.id}-c`));
  finished.set(u.id, { subject, at: tip?.ok ? "record" : checked ? "checks" : "review" });
}
// a batch is recorded as a whole, by the record of the unit that started it: each of its units is
// done then, with the subject that the record names. A batch that was not recorded is built again.
for (const u of table.units) {
  if (!u.batch) continue;
  const rec = lastResult(`batch ${u.id} record`) as
    | { ok?: boolean; units?: { unit?: string; subject?: string }[] }
    | undefined;
  if (rec?.ok)
    for (const x of rec.units ?? [])
      if (x.unit && x.subject && byId.has(x.unit)) finished.set(x.unit, { subject: x.subject });
}
// the units of an earlier resume
const doneFile = flag("--done")[0];
if (doneFile) {
  const raw = JSON.parse(await readFile(doneFile, "utf8")) as { done?: Record<string, Done> };
  for (const [id, d] of Object.entries(raw.done ?? raw) as [string, Done][])
    if (byId.has(id) && !finished.has(id)) finished.set(id, { subject: d.subject, at: d.at });
}

/** The sha, the subject and the unit of the trailer of a commit. */
const FORMAT = "%H%x1f%s%x1f%(trailers:key=Round-Unit,valueonly,separator=%x2C)";
const parse = (log: string): Commit[] =>
  log
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha = "", subject = "", unit = ""] = l.split("\x1f");
      return { sha, subject, unit: unit.trim() || null };
    });

/** The commits of a branch above the base, oldest first. */
const commitsOf = (branch: string): Commit[] | null => {
  const out = tryGit("log", "--reverse", `--format=${FORMAT}`, `${base}..${branch}`);
  if (out === null) return null;
  return parse(out);
};

const done: Record<string, Done> = {};
const lanes = [...new Set(table.units.map((u) => u.lane))];
const branchOf = (lane: string) => `lane/${table.version}/${lane}`;
const onLane = new Map<string, Commit[]>();
for (const lane of lanes) {
  const c = commitsOf(branchOf(lane));
  if (c) onLane.set(lane, c);
}

/** The commits of the branch of a unit's line, as the unit's commit is looked for in them. */
const listsOf = (u: Unit) => {
  // a commit of a fork branch is on the branch of its line until the join cherry-picks it
  const lists = [onLane.get(u.lane) ?? []];
  if (u.branch !== undefined) lists.push(commitsOf(`${branchOf(u.lane)}+${u.branch}`) ?? []);
  return lists;
};
/** Whether a commit changes a path that the unit may change. */
const touches = (sha: string, u: Unit) => {
  const changed = (tryGit("show", "--name-only", "--format=", sha) ?? "")
    .split("\n")
    .filter(Boolean);
  return changed.some((p) =>
    (u.files ?? []).some((f) => p === f || p.startsWith(f.endsWith("/") ? f : `${f}/`)),
  );
};
/** The units that finished, whose subject no commit of their lane has any more. */
const reworded: [string, { subject: string; at?: Done["at"] }][] = [];
for (const [id, f] of finished) {
  const u = byId.get(id)!;
  const lists = listsOf(u);
  // the trailer names the commit; a commit without one is found by its subject
  const named = lists.map((l) => l.filter((c) => c.unit === id)).find((h) => h.length);
  const hits = lists.map((l) => l.filter((c) => c.unit === null && c.subject === f.subject));
  const found = named ?? hits.find((h) => h.length) ?? [];
  if (found.length === 1) {
    done[id] = {
      lane: u.lane,
      sha: found[0]!.sha,
      extra: "",
      subject: found[0]!.subject,
      ...(f.at ? { at: f.at } : {}),
    };
  } else if (!found.length) {
    reworded.push([id, f]);
  } else {
    notes.push(
      found.length
        ? `${id}: ${found.length} commits of ${branchOf(u.lane)} have the subject "${f.subject}"; it is not done`
        : `${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}"; it is not done`,
    );
  }
}

// A commit whose subject changed (a reword in the fix pass of its review, and the fold after it) is
// the commit that follows the last finished unit before it on its line and changes the files of the
// unit. It is found that way, and its sha and subject are the ones it has now.
for (const [id, f] of reworded) {
  const u = byId.get(id)!;
  const lists = listsOf(u);
  const same = (v: Unit) => v.lane === u.lane && v.branch === u.branch;
  const before = table.units
    .slice(0, table.units.indexOf(u))
    .filter((v) => same(v) && done[v.id])
    .at(-1);
  const taken = new Set(Object.values(done).map((d) => d.sha));
  let found: Commit | undefined;
  for (const list of lists) {
    const at = before ? list.findIndex((c) => c.sha === done[before.id]!.sha) : -1;
    const next = list[at + 1];
    const free = next && next.unit === null && !taken.has(next.sha);
    if ((before ? at >= 0 : true) && free && touches(next.sha, u)) {
      found = next;
      break;
    }
  }
  if (found) {
    done[id] = {
      lane: u.lane,
      sha: found.sha,
      extra: "",
      subject: found.subject,
      ...(f.at ? { at: f.at } : {}),
    };
    notes.push(
      `${id}: its commit was found by its parent and its files, as the subject changed from "${f.subject}" to "${found.subject}"`,
    );
  } else
    notes.push(
      `${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}", and none that follows the unit before it changes its files; it is not done`,
    );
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
  const above = commits.slice(last + 1).map(({ sha, subject }) => ({ sha, subject }));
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

// the units of other lanes that each line holds already. A fork line that was not made yet starts at
// the commit of the unit before the fork in its lane, so it holds what that commit holds
const covered: Record<string, string[]> = {};
const lineOfUnit = (u: Unit) => (u.branch === undefined ? u.lane : `${u.lane}+${u.branch}`);
const lineNames = [...new Set(table.units.map(lineOfUnit))];
for (const line of lineNames) {
  const lane = line.split("+")[0]!;
  const fork = table.units.find((u) => lineOfUnit(u) === line && u.branch !== undefined);
  let head = tryGit("rev-parse", "--verify", `lane/${table.version}/${line}`);
  if (head === null && fork) {
    const before = table.units
      .slice(0, table.units.indexOf(fork))
      .filter((u) => u.lane === lane && u.branch === undefined)
      .at(-1);
    head = (before && done[before.id]?.sha) || tryGit("rev-parse", "--verify", base);
  }
  if (head === null) continue;
  const below = commitsOf(head) ?? [];
  const subjects = new Set(below.map((c) => c.subject));
  const named = new Set(below.map((c) => c.unit));
  // the units of the PR branches under the head: `point` makes a PR branch only with the commits
  // of its units. A branch with nothing above the base (merged, or from another round) says nothing
  const inPr = new Set(
    (table.prs ?? [])
      .filter(
        (pr) =>
          tryGit("merge-base", "--is-ancestor", pr.branch, head) !== null &&
          tryGit("merge-base", "--is-ancestor", pr.branch, base) === null,
      )
      .flatMap((pr) => pr.units),
  );
  const held = Object.entries(done)
    .filter(([id]) => byId.get(id)?.kind === "commit" && byId.get(id)?.lane !== lane)
    .filter(
      ([id, d]) =>
        inPr.has(id) ||
        named.has(id) ||
        tryGit("merge-base", "--is-ancestor", d.sha, head) !== null ||
        subjects.has(d.subject),
    )
    .map(([id]) => id);
  if (held.length) covered[line] = held;
}

// the fork lines whose join ran, whether or not the unit that joins them finished
const joined = lineNames.filter((line) => {
  const ids = Object.keys(done).filter((id) => lineOfUnit(byId.get(id)!) === line);
  const onItsLane = (id: string) =>
    (onLane.get(byId.get(id)!.lane) ?? []).some((c) => c.sha === done[id]!.sha);
  return line.includes("+") && ids.length > 0 && ids.every(onItsLane);
});

// the fork lines that exist, and the commit each lane sits on below its own commits
const madeLines = lineNames.filter(
  (l) => l.includes("+") && tryGit("rev-parse", "--verify", `lane/${table.version}/${l}`) !== null,
);
const baseOf: Record<string, string> = {};
const baseSha = tryGit("rev-parse", "--verify", base);
for (const lane of lanes) {
  const head = tryGit("rev-parse", "--verify", branchOf(lane));
  if (head === null) continue;
  const first = table.units.find((u) => u.lane === lane && u.branch === undefined && done[u.id]);
  const below = first ? tryGit("rev-parse", "--verify", `${done[first.id]!.sha}^`) : head;
  if (below !== null && below !== baseSha) baseOf[lane] = below;
}
// a fork line holds commits of other units below its own, which the next run must expect there
for (const line of madeLines) {
  const head = tryGit("rev-parse", "--verify", `lane/${table.version}/${line}`);
  if (head === null) continue;
  const own = table.units.find(
    (u) =>
      lineOfUnit(u) === line &&
      done[u.id] &&
      tryGit("merge-base", "--is-ancestor", done[u.id]!.sha, head) !== null,
  );
  const below = own ? tryGit("rev-parse", "--verify", `${done[own.id]!.sha}^`) : head;
  if (below !== null && below !== baseSha) baseOf[line] = below;
}

// the PRs from the lowest that are done; the last PR is built again
const donePrs: Record<string, DonePr> = {};
const prs = table.prs ?? [];
let below = base;
for (const pr of prs.slice(0, -1)) {
  const ok = (lastResult(`point ${pr.id} after`) as { ok?: boolean } | undefined)?.ok;
  const units = pr.units.filter((id) => byId.get(id)?.kind === "commit");
  if (
    !ok ||
    units.some((id) => !done[id] || done[id].at) ||
    tryGit("rev-parse", "--verify", pr.branch) === null
  )
    break;
  const onBranch = tryGit("log", "--reverse", `--format=${FORMAT}`, `${below}..${pr.branch}`) ?? "";
  const commits = parse(onBranch).flatMap((c) => {
    const unit = units.find((id) => (c.unit ? c.unit === id : done[id]?.subject === c.subject));
    return unit ? [{ unit, sha: c.sha, message: c.subject }] : [];
  });
  if (commits.length !== units.length) {
    notes.push(
      `${pr.id}: its branch ${pr.branch} does not hold the commit of every unit; it is built again`,
    );
    break;
  }
  donePrs[pr.id] = { commits };
  below = pr.branch;
}

console.log(
  JSON.stringify({
    done,
    donePrs,
    covered,
    joined,
    madeLines,
    baseOf,
    unfinished,
    notes,
  } satisfies Report),
);
