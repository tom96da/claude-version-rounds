// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The checks of unit-commit.mjs on throwaway repositories under the system's temporary directory.

import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/unit-commit.mjs");
const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
const tool = (args: string[], input: unknown) => {
  try {
    return JSON.parse(
      execFileSync("node", [TOOL, ...args], { input: JSON.stringify(input), encoding: "utf8" }),
    );
  } catch (e) {
    return JSON.parse((e as { stdout: string }).stdout);
  }
};
// a repository with three files on main and the lane branch checked out
const repo = async () => {
  const d = await realpath(await mkdtemp(path.join(tmpdir(), "unit-commit-")));
  dirs.push(d);
  const g = (...a: string[]) => execFileSync("git", ["-C", d, ...a], { encoding: "utf8" }).trim();
  g("init", "-q", "-b", "main");
  g("config", "user.email", "m@x");
  g("config", "user.name", "m");
  for (const f of ["a.txt", "b.txt", "c.txt"]) await writeFile(path.join(d, f), f);
  g("add", ".");
  g("commit", "-qm", "base");
  g("switch", "-qc", "lane/v/L");
  const commit = async (subject: string, files: string[], removed: string[] = []) => {
    for (const f of files) {
      await mkdir(path.dirname(path.join(d, f)), { recursive: true });
      await writeFile(path.join(d, f), `${subject}\n`);
    }
    if (removed.length) g("rm", "-q", ...removed);
    g("add", ".");
    g("commit", "-qm", subject);
    return g("rev-parse", "HEAD");
  };
  return { d, g, commit };
};

test("record passes a commit that deletes a path of the unit", async () => {
  const { d, commit } = await repo();
  const parent = await commit("one", ["u/x.txt"]);
  await commit("two", ["u/x.txt"], ["a.txt"]);
  const r = tool(["record", d], { parent, files: ["u/", "a.txt"] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.truncated).toBeUndefined();
});

test("record passes a deletion that the implementer reported", async () => {
  const { d, commit } = await repo();
  const parent = await commit("one", ["u/x.txt"]);
  await commit("two", ["u/x.txt"], ["a.txt"]);
  expect(tool(["record", d], { parent, files: ["u/"], changed: ["a.txt"] }).ok).toBe(true);
});

test("record flags a tree that lost files nobody deleted", async () => {
  const { d, commit } = await repo();
  const parent = await commit("one", ["u/x.txt"]);
  await commit("two", ["u/y.txt"], ["a.txt", "b.txt"]);
  const r = tool(["record", d], { parent, files: ["u/"] });
  expect(r.ok).toBe(false);
  expect(r.truncated).toBe(true);
  expect(r.lost).toEqual(["a.txt", "b.txt"]);
});

test("record flags a lost file even when the commit adds as many files as it lost", async () => {
  const { d, commit } = await repo();
  const parent = await commit("one", ["u/x.txt"]);
  await commit("two", ["u/y.txt"], ["a.txt"]);
  const r = tool(["record", d], { parent, files: ["u/"] });
  expect(r.truncated).toBe(true);
  expect(r.lost).toEqual(["a.txt"]);
});

// two unit commits replayed onto a new base, as a rebase does
const rebased = async () => {
  const r = await repo();
  const o1 = await r.commit("u1", ["u/1.txt"]);
  const o2 = await r.commit("u2", ["u/2.txt"], ["c.txt"]);
  r.g("switch", "-qc", "other", "main");
  const base = await r.commit("other", ["o.txt"]);
  r.g("cherry-pick", o1, o2);
  const [n1, n2] = r.g("log", "--reverse", "--format=%H", `${base}..HEAD`).split("\n");
  return { ...r, base, o1, o2, n1, n2 };
};

test("remap passes rebased commits in order with their subjects and file counts", async () => {
  const { d, base, o1, o2, n1, n2 } = await rebased();
  const r = tool(["remap", d], {
    below: base,
    units: [
      { unit: "U1", old: o1, new: n1 },
      { unit: "U2", old: o2, new: n2 },
    ],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
});

test("remap refuses new commits out of their order", async () => {
  const { d, base, o1, o2, n1, n2 } = await rebased();
  const r = tool(["remap", d], {
    below: base,
    units: [
      { unit: "U2", old: o2, new: n2 },
      { unit: "U1", old: o1, new: n1 },
    ],
  });
  expect(r.errors.join()).toMatch(/not the new commits in order/);
});

test("remap refuses a new commit whose subject differs from the old one", async () => {
  const { d, base, o1, n1, n2 } = await rebased();
  const r = tool(["remap", d], {
    below: base,
    units: [
      { unit: "U1", old: o1, new: n1 },
      { unit: "U2", old: o1, new: n2 },
    ],
  });
  expect(r.errors.join()).toMatch(/U2: the new commit .* has the subject "u2", the old one "u1"/);
});

test("remap refuses a new commit that changes the file count otherwise", async () => {
  const { d, g, base, o1, o2, n1 } = await rebased();
  g("reset", "-q", "--hard", n1);
  await writeFile(path.join(d, "u/2.txt"), "u2\n");
  g("add", ".");
  g("commit", "-qm", "u2");
  const n2 = g("rev-parse", "HEAD");
  const r = tool(["remap", d], {
    below: base,
    units: [
      { unit: "U1", old: o1, new: n1 },
      { unit: "U2", old: o2, new: n2 },
    ],
  });
  expect(r.errors.join()).toMatch(
    /U2: the new commit .* changes the file count by 1, the old one by 0/,
  );
});

test("remap reads the new commits from the log when they are not given", async () => {
  const { d, g, base, o1, o2 } = await rebased();
  // a fold rewrote the second commit and added a file to it
  await writeFile(path.join(d, "u/3.txt"), "3\n");
  g("add", ".");
  g("commit", "-q", "--amend", "--no-edit");
  const r = tool(["remap", d], {
    below: base,
    units: [
      { unit: "U1", old: o1 },
      { unit: "U2", old: o2 },
    ],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  // the commits had no trailer, so they are written again with it
  expect(r.units.map((u: { new: string }) => u.new)).toEqual([
    g("rev-parse", "HEAD^"),
    g("rev-parse", "HEAD"),
  ]);
});

test("remap that writes the commits again moves the branch it was given, not only HEAD", async () => {
  const { d, g, base, o1, o2 } = await rebased();
  // the stage worktree is detached at the branch, so no branch is checked out
  g("branch", "-f", "lane/v/A", "HEAD");
  g("switch", "-q", "--detach", "HEAD");
  const r = tool(["remap", d], {
    below: base,
    head: "lane/v/A",
    units: [
      { unit: "U1", old: o1 },
      { unit: "U2", old: o2 },
    ],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(g("rev-parse", "lane/v/A")).toBe(g("rev-parse", "HEAD"));
  expect(g("rev-parse", "lane/v/A")).toBe(r.units[1].new);
});

test("remap reading the log refuses a range with fewer commits than units", async () => {
  const { d, o1, o2, n1 } = await rebased();
  const r = tool(["remap", d], {
    below: n1,
    units: [
      { unit: "U1", old: o1 },
      { unit: "U2", old: o2 },
    ],
  });
  expect(r.errors.join()).toMatch(/U2: .* has no commit at its place 2/);
});

test("remap checks the range below the head it is given instead of HEAD", async () => {
  const { d, g, base, o1, o2, n1, n2 } = await rebased();
  g("switch", "-q", "--detach", n1);
  const r = tool(["remap", d], {
    below: base,
    head: "other",
    units: [
      { unit: "U1", old: o1, new: n1 },
      { unit: "U2", old: o2, new: n2 },
    ],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.below).toBe(base);
});

test("history passes a lane at its recorded head whose commits are recorded", async () => {
  const { d, commit } = await repo();
  await commit("u1", ["u/1.txt"]);
  const head = await commit("u2", ["u/2.txt"]);
  expect(tool(["history", d], { base: "main", head, subjects: ["u1", "u2"] }).ok).toBe(true);
});

test("history refuses a head that is not the recorded one", async () => {
  const { d, commit } = await repo();
  const head = await commit("u1", ["u/1.txt"]);
  await commit("u2", ["u/2.txt"]);
  expect(
    tool(["history", d], { base: "main", head, subjects: ["u1", "u2"] }).errors.join(),
  ).toMatch(/not the recorded/);
});

test("history refuses a commit that no record names", async () => {
  const { d, commit } = await repo();
  await commit("stray", ["s.txt"]);
  const head = await commit("u1", ["u/1.txt"]);
  expect(tool(["history", d], { base: "main", head, subjects: ["u1"] }).errors.join()).toMatch(
    /no unit record names: \[".{8}: stray"\]/,
  );
});

test("history passes over a commit that only adds a standard submodule", async () => {
  const { d, commit } = await repo();
  await commit("add std", ["std/x/README", "LICENSES"]);
  const head = await commit("u1", ["u/1.txt"]);
  expect(
    tool(["history", d], {
      base: "main",
      head,
      subjects: ["u1"],
      standardsPaths: ["std/", "LICENSES"],
    }).ok,
  ).toBe(true);
});

test("history refuses a commit that touches a path outside the standards paths", async () => {
  const { d, commit } = await repo();
  await commit("add std", ["std/x/README", "s.txt"]);
  const head = await commit("u1", ["u/1.txt"]);
  expect(
    tool(["history", d], {
      base: "main",
      head,
      subjects: ["u1"],
      standardsPaths: ["std/"],
    }).errors.join(),
  ).toMatch(/no unit record names: \[".{8}: add std"\]/);
});

// a repository with a bare origin, and the snapshot taken at the start of a run
const guarded = async () => {
  const r = await repo();
  const bare = await realpath(await mkdtemp(path.join(tmpdir(), "unit-commit-origin-")));
  dirs.push(bare);
  execFileSync("git", ["init", "-q", "--bare", bare]);
  r.g("remote", "add", "origin", bare);
  r.g("branch", "release/1.0", "main");
  r.g("push", "-q", "origin", "main", "release/1.0");
  const own = { branches: ["lane/v/", "backup-"], worktrees: `${r.d}-run/` };
  const protect = ["main", "release/*", "develop"];
  const start = tool(["guard", r.d], { own, protect }).snapshot;
  return { ...r, own, protect, start, check: () => tool(["guard", r.d], { own, protect, start }) };
};

test("guard passes branches and worktrees of the run's own", async () => {
  const { d, g, commit, check } = await guarded();
  await commit("u1", ["u/1.txt"]);
  g("branch", "backup-L", "HEAD");
  g("worktree", "add", "-q", "-b", "lane/v/L2", `${d}-run/L2`, "main");
  dirs.push(`${d}-run`);
  const r = check();
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
});

test("guard leaves the work of the user alone: branches, a worktree, the checkout and a push of another branch", async () => {
  const { d, g, check } = await guarded();
  // the user makes, moves and removes branches of their own, in a worktree and in the checkout
  g("branch", "feature/vue-compat", "main");
  g("branch", "feature/compat-pages", "main");
  await writeFile(path.join(d, "mine.txt"), "mine");
  g("add", ".");
  g("commit", "-qm", "the user's commit");
  g("branch", "-f", "feature/vue-compat", "HEAD");
  g("branch", "-D", "feature/vue-compat");
  g("worktree", "add", "-q", "--detach", `${d}-elsewhere`, "main");
  dirs.push(`${d}-elsewhere`);
  g("push", "-q", "origin", "feature/compat-pages");
  g("switch", "-q", "main");
  const r = check();
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
});

test("guard refuses a moved main", async () => {
  const { g, check } = await guarded();
  g("switch", "-q", "main");
  await writeFile(path.join(g("rev-parse", "--show-toplevel"), "m.txt"), "m");
  g("add", ".");
  g("commit", "-qm", "on main");
  expect(check().errors.join()).toMatch(/the protected branch main moved from/);
});

test("guard refuses a protected branch that matches a pattern and was deleted", async () => {
  const { g, check } = await guarded();
  g("branch", "-D", "release/1.0");
  expect(check().errors.join()).toMatch(/the protected branch release\/1\.0 was deleted/);
});

test("guard refuses a worktree that was removed", async () => {
  const { d, g, own, protect } = await guarded();
  g("worktree", "add", "-q", "--detach", `${d}-elsewhere`, "main");
  dirs.push(`${d}-elsewhere`);
  const start = tool(["guard", d], { own, protect }).snapshot;
  g("worktree", "remove", "--force", `${d}-elsewhere`);
  expect(tool(["guard", d], { own, protect, start }).errors.join()).toMatch(/was removed/);
});

test("guard refuses a push of a protected branch or of a branch of the run", async () => {
  const { d, g, commit, own, protect, start } = await guarded();
  await commit("u1", ["u/1.txt"]);
  g("push", "-q", "origin", "lane/v/L");
  expect(tool(["guard", d], { own, protect, start }).errors.join()).toMatch(/differs on origin/);
  g("push", "-q", "origin", "-d", "lane/v/L");
  g("push", "-q", "-f", "origin", "HEAD:release/1.0");
  expect(tool(["guard", d], { own, protect, start }).errors.join()).toMatch(/differs on origin/);
});

const markOf = (g: (...a: string[]) => string, rev: string) =>
  g("log", "-1", "--format=%(trailers:key=Round-Unit,valueonly)", rev).trim();

test("record names the unit in the commit and keeps its tree, author and other trailers", async () => {
  const { d, g, commit } = await repo();
  const parent = await commit("one", ["u/x.txt"]);
  await writeFile(path.join(d, "u/y.txt"), "y\n");
  g("add", ".");
  g("commit", "-qm", "two\n\n- body\n\nCo-Authored-By: a <a@x>", "--author=other <o@x>");
  const before = g("log", "-1", "--format=%T %an %ae %ad");
  const r = tool(["record", d], { unit: "U-2", parent, files: ["u/"] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.sha).toBe(g("rev-parse", "HEAD"));
  expect(g("rev-parse", "lane/v/L")).toBe(r.sha);
  expect(markOf(g, "HEAD")).toBe("U-2");
  expect(g("log", "-1", "--format=%B")).toContain("Co-Authored-By: a <a@x>\nRound-Unit: U-2");
  expect(g("log", "-1", "--format=%T %an %ae %ad")).toBe(before);
  // a second record leaves the commit as it is
  expect(tool(["record", d], { unit: "U-2", parent, files: ["u/"] }).sha).toBe(r.sha);
});

/** Two commits of units with their trailers. */
const marked = async () => {
  const r = await repo();
  const o1 = await r.commit("u1\n\nRound-Unit: U1", ["u/1.txt"]);
  const o2 = await r.commit("u2\n\nRound-Unit: U2", ["u/2.txt"]);
  const units = [
    { unit: "U1", old: o1, subject: "u1" },
    { unit: "U2", old: o2, subject: "u2" },
  ];
  /** Gives the first commit another message, as the fold of a stage does. */
  const reword = (message: string) => {
    r.g("reset", "-q", "--hard", o1);
    r.g("commit", "-q", "--amend", "-m", message);
    r.g("cherry-pick", o2);
  };
  return { ...r, o1, o2, units, reword };
};
const pointed = (d: string, units: object[], more: object = {}) =>
  tool(["point", d, "feature/p"], { sha: "HEAD", below: "main", units, ...more });

test("point finds the units by their trailers whatever the subjects are", async () => {
  const { d, g, units, reword } = await marked();
  reword("anything else\n\nRound-Unit: U1");
  const r = pointed(d, units);
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.units).toEqual([
    { unit: "U1", new: g("rev-parse", "HEAD^"), subject: "anything else" },
    { unit: "U2", new: g("rev-parse", "HEAD"), subject: "u2" },
  ]);
});

test("point after a fold puts back a trailer that a reword dropped", async () => {
  const { d, g, units, reword } = await marked();
  reword("u1, reworded");
  g("branch", "feature/other", "HEAD^");
  const r = pointed(d, units, { folded: true, branches: ["feature/other"] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(markOf(g, "HEAD^")).toBe("U1");
  expect(markOf(g, "HEAD")).toBe("U2");
  expect(g("rev-parse", "feature/p")).toBe(g("rev-parse", "HEAD"));
  expect(g("rev-parse", "feature/other")).toBe(g("rev-parse", "HEAD^"));
  expect(g("status", "--porcelain")).toBe("");
});

test("point refuses a dropped trailer where no fold ran, a lost commit and another order", async () => {
  const { d, g, units, reword } = await marked();
  expect(pointed(d, [units[1]!, units[0]!], { folded: true }).ok).toBe(false);
  expect(pointed(d, [...units, { unit: "U3", subject: "u3" }], { folded: true }).ok).toBe(false);
  reword("u1, reworded");
  expect(pointed(d, units).ok).toBe(false);
  expect(g("branch", "--list", "feature/p")).toBe("");
});

test("history takes a commit whose trailer names a unit that has a commit", async () => {
  const { d, g, reword } = await marked();
  reword("anything else\n\nRound-Unit: U1");
  const input = { base: "main", head: g("rev-parse", "HEAD"), subjects: ["u2"] };
  expect(tool(["history", d], input).ok).toBe(false);
  expect(tool(["history", d], { ...input, known: ["U1", "U2"] }).ok).toBe(true);
});

test("strip takes the trailers out, keeps the trees and moves the branches of the round", async () => {
  const { d, g } = await marked();
  g("branch", "feature/p1", "HEAD^");
  g("branch", "feature/p2", "HEAD");
  g("branch", "mine", "HEAD^");
  const trees = g("log", "--format=%T %an %ad", "main..HEAD");
  const kept = g("rev-parse", "mine");
  const r = tool(["strip", d, "feature/p2"], {
    below: "main",
    branches: ["feature/p1", "lane/v/"],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(g("log", "--format=%B", "main..feature/p2")).not.toContain("Round-Unit");
  expect(g("log", "--format=%T %an %ad", "main..feature/p2")).toBe(trees);
  expect(g("rev-parse", "feature/p1")).toBe(g("rev-parse", "feature/p2^"));
  expect(g("rev-parse", "lane/v/L")).toBe(g("rev-parse", "feature/p2"));
  expect(g("rev-parse", "mine")).toBe(kept);
  expect(r.moved[kept]).toBe(g("rev-parse", "feature/p1"));
});

test("strip leaves commits that a remote branch holds", async () => {
  const { d, g } = await marked();
  g("update-ref", "refs/remotes/origin/p", "HEAD");
  const before = g("rev-parse", "HEAD");
  const r = tool(["strip", d, "lane/v/L"], { below: "main" });
  expect(r.errors.join()).toMatch(/is on a remote branch/);
  expect(g("rev-parse", "HEAD")).toBe(before);
});

const CO = "Co-Authored-By: a <a@x>";
const SHAPES = {
  "beside the other trailers": `two\n\n- body\n\n${CO}`,
  "with no body": "two",
  "with a divider line in the body": `two\n\n- body\n---\n- more\n\n${CO}`,
  "marked above the other trailers": `two\n\n- body\n\nRound-Unit: U-2\n\n${CO}`,
  "marked below the other trailers": `two\n\n- body\n\n${CO}\n\nRound-Unit: U-2`,
};
for (const [shape, message] of Object.entries(SHAPES))
  test(`the unit trailer leaves the message as it was: ${shape}`, async () => {
    const { d, g, commit } = await repo();
    const parent = await commit("one", ["u/x.txt"]);
    await writeFile(path.join(d, "u/y.txt"), "y\n");
    g("add", ".");
    g("commit", "-qm", message);
    expect(tool(["record", d], { unit: "U-2", parent, files: ["u/"] }).ok).toBe(true);
    expect(markOf(g, "HEAD")).toBe("U-2");
    // the other trailers are still read as trailers while the unit is named
    const co = g("log", "-1", "--format=%(trailers:key=Co-Authored-By,valueonly)").trim();
    if (message.includes(CO)) expect(co).toBe("a <a@x>");
    expect(tool(["strip", d, "lane/v/L"], { below: parent }).ok).toBe(true);
    const plain = message.replace(/\n\nRound-Unit: U-2/, "");
    expect(g("log", "-1", "--format=%B")).toBe(plain);
  });

/** A line with the commit of U2, to be rebased onto the commit of U1 of another line. */
const repaired = async () => {
  const r = await repo();
  const o1 = await r.commit("u1\n\nRound-Unit: U1", ["u/1.txt"]);
  r.g("switch", "-qc", "lane/v/M", "main");
  const o2 = await r.commit("u2\n\nRound-Unit: U2", ["u/2.txt"]);
  const input = {
    base: "main",
    units: [{ unit: "U2", old: o2, subject: "u2" }],
    contains: [{ unit: "U1", old: o1, subject: "u1" }],
    known: ["U1", "U2"],
  };
  const verify = (more: object = {}) => tool(["verify", r.d, "lane/v/M"], { ...input, ...more });
  return { ...r, o1, o2, verify };
};

test("verify takes a repair that put the units it names under the line, and reads the commits", async () => {
  const { g, o1, verify } = await repaired();
  expect(verify().errors.join()).toMatch(/does not hold the commit of U1/);
  g("rebase", "-q", o1);
  const r = verify();
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.units).toEqual([{ unit: "U2", new: g("rev-parse", "HEAD"), subject: "u2" }]);
  expect(r.head).toBe(g("rev-parse", "HEAD"));
  expect(r.below).toBe(o1);
  expect(r.holds).toEqual(["U1", "U2"]);
});

test("verify refuses a line that holds two commits of one unit", async () => {
  const { g, o1, verify } = await repaired();
  g("rebase", "-q", o1);
  const head = g("rev-parse", "HEAD");
  g("commit", "-q", "--allow-empty", "-m", "u2 once more\n\nRound-Unit: U2");
  expect(verify().errors.join()).toMatch(/two commits of U2/);
  g("reset", "-q", "--hard", head);
  expect(verify().ok).toBe(true);
});

test("verify refuses a repair that lost a commit of the line", async () => {
  const { g, o1, verify } = await repaired();
  g("reset", "-q", "--hard", o1);
  expect(verify().errors.join()).toMatch(/does not hold the commit of U2/);
});

test("verify refuses a commit of no unit, a unit on top of the line's own and a detached head", async () => {
  const { g, o1, o2, commit, verify } = await repaired();
  g("cherry-pick", o1);
  expect(verify().errors.join()).toMatch(/the head of the line is not the commit of U2/);
  g("reset", "-q", "--hard", o2);
  g("rebase", "-q", o1);
  await commit("stray", ["s.txt"]);
  expect(verify({ units: [] }).errors.join()).toMatch(/no unit record names/);
  g("switch", "-q", "--detach", "HEAD^");
  expect(verify().errors.join()).toMatch(/is not on lane\/v\/M/);
});

test("verify takes a line with no commit of its own that a repair gave a commit it lacked", async () => {
  const { g, o1, verify } = await repaired();
  g("reset", "-q", "--hard", "main");
  const more = { units: [], head: g("rev-parse", "main") };
  g("cherry-pick", o1);
  const r = verify(more);
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.below).toBe(g("rev-parse", "HEAD"));
});

test("verify refuses commits of the line out of order, and a moved head with none of its own", async () => {
  const { g, commit, verify, o2 } = await repaired();
  const o3 = await commit("u3\n\nRound-Unit: U3", ["u/3.txt"]);
  const units = [
    { unit: "U3", old: o3, subject: "u3" },
    { unit: "U2", old: o2, subject: "u2" },
  ];
  expect(verify({ units, contains: [] }).errors.join()).toMatch(/not in the order of their units/);
  expect(verify({ units: [], contains: [], head: o2 }).errors.join()).toMatch(
    /the head is not the recorded/,
  );
  g("reset", "-q", "--hard", o2);
  expect(verify({ units: [], contains: [], head: o2 }).ok).toBe(true);
});

/** Three commits that each touch a file of their own, the lane being checked out. */
const folded = async () => {
  const r = await repo();
  const base = r.g("rev-parse", "HEAD");
  const c1 = await r.commit("u1\n\nRound-Unit: U1", ["u/1.txt"]);
  const c2 = await r.commit("u2\n\nRound-Unit: U2", ["u/2.txt"]);
  const c3 = await r.commit("u3\n\nRound-Unit: U3", ["u/3.txt"]);
  const edit = (f: string, text: string) => writeFile(path.join(r.d, f), text);
  const log = () => r.g("log", "--reverse", "--format=%s", `${base}..HEAD`).split("\n");
  return { ...r, base, c1, c2, c3, edit, log };
};

test("settle puts each changed path into the commit that touched it last, and folds", async () => {
  const { d, g, base, c3, edit, log } = await folded();
  await edit("u/1.txt", "one, formatted\n");
  await edit("u/3.txt", "three, formatted\n");
  const r = tool(["settle", d], { base, backup: "refs/rounds/v/backup/L" });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.folded).toBe(true);
  // three commits as before, the trailers kept, nothing left to commit
  expect(log()).toEqual(["u1", "u2", "u3"]);
  expect(
    g("log", "--format=%(trailers:key=Round-Unit,valueonly)", `${base}..HEAD`).replace(/\n+/g, ","),
  ).toBe("U3,U2,U1");
  expect(g("status", "--porcelain")).toBe("");
  expect(g("show", "HEAD~2:u/1.txt")).toBe("one, formatted");
  expect(g("show", "HEAD:u/3.txt")).toBe("three, formatted");
  expect(g("rev-parse", "refs/rounds/v/backup/L")).toBe(c3);
});

test("settle with nothing changed and no fixup commit does nothing", async () => {
  const { d, g, base } = await folded();
  const head = g("rev-parse", "HEAD");
  const r = tool(["settle", d], { base });
  expect(r.ok).toBe(true);
  expect(r.folded).toBe(false);
  expect(g("rev-parse", "HEAD")).toBe(head);
});

test("fixup puts the changes of a fixer into the commits it names, and a path the fixer leaves goes by its last commit", async () => {
  const { d, g, base, c1, c2, edit, log } = await folded();
  await edit("u/1.txt", "fix for one\n");
  await edit("u/2.txt", "fix for two\n");
  await edit("u/3.txt", "left over\n");
  const r = tool(["fixup", d], {
    base,
    changes: [
      { commit: c1, paths: ["u/1.txt"] },
      { commit: c2, paths: ["u/2.txt"] },
    ],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(log()).toEqual(["u1", "u2", "u3"]);
  expect(g("show", "HEAD~2:u/1.txt")).toBe("fix for one");
  expect(g("show", "HEAD~1:u/2.txt")).toBe("fix for two");
  expect(g("show", "HEAD:u/3.txt")).toBe("left over");
});

test("fixup takes a commit outside the range as the commit that touched the path last", async () => {
  const { d, g, base, edit, log } = await folded();
  const outside = g("rev-parse", `${base}`);
  await edit("u/2.txt", "fix\n");
  const r = tool(["fixup", d], { base, changes: [{ commit: outside, paths: ["u/2.txt"] }] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(log()).toEqual(["u1", "u2", "u3"]);
  expect(g("show", "HEAD~1:u/2.txt")).toBe("fix");
});

test("fixup refuses a path that two commits claim, and commits nothing", async () => {
  const { d, g, base, c1, c2, edit } = await folded();
  await edit("u/1.txt", "x\n");
  const head = g("rev-parse", "HEAD");
  const r = tool(["fixup", d], {
    base,
    changes: [
      { commit: c1, paths: ["u/1.txt"] },
      { commit: c2, paths: ["u/1.txt"] },
    ],
  });
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/u\/1\.txt is claimed by two commits/);
  expect(g("rev-parse", "HEAD")).toBe(head);
  expect(g("status", "--porcelain")).toBe("M u/1.txt");
});

test("settle refuses a new file that nobody named, and commits nothing", async () => {
  const { d, g, base, edit } = await folded();
  await edit("u/1.txt", "x\n");
  await edit("u/new.txt", "new\n");
  const head = g("rev-parse", "HEAD");
  const r = tool(["settle", d], { base });
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/u\/new\.txt is a new file/);
  expect(g("rev-parse", "HEAD")).toBe(head);
});

test("fixup takes a new file that an entry names", async () => {
  const { d, g, base, c2, edit, log } = await folded();
  await edit("u/test.txt", "a test\n");
  const r = tool(["fixup", d], { base, changes: [{ commit: c2, paths: ["u/test.txt"] }] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(log()).toEqual(["u1", "u2", "u3"]);
  expect(g("show", "HEAD~1:u/test.txt")).toBe("a test");
});

test("a fold that conflicts leaves the fixup commits, as they were, for an agent", async () => {
  const { d, g, base, c1, c2, c3, edit } = await folded();
  // the third commit changes what the second one wrote, so a fix of the second one conflicts
  await edit("u/2.txt", "u3 changed it\n");
  g("add", ".");
  g("commit", "-qm", "u3b\n\nRound-Unit: U3");
  await edit("u/2.txt", "a fix of the second commit\n");
  const head = g("rev-parse", "HEAD");
  const r = tool(["fixup", d], { base, changes: [{ commit: c2, paths: ["u/2.txt"] }] });
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/the fold conflicts/);
  // no rebase is left in progress, and the work is in the fixup commit
  expect(g("status", "--porcelain")).toBe("");
  expect(g("log", "-1", "--format=%s")).toMatch(/^fixup! u2/);
  expect(g("rev-parse", "HEAD~1")).toBe(head);
  expect(c1).not.toBe(c3);
});

/** A lane with the head before a unit, and the files that the implementer left in the worktree. */
const implemented = async () => {
  const r = await repo();
  const parent = await r.commit("before", ["u/0.txt"]);
  const write = (f: string, text: string) =>
    mkdir(path.dirname(path.join(r.d, f)), { recursive: true }).then(() =>
      writeFile(path.join(r.d, f), text),
    );
  const input = {
    unit: "U-1",
    parent,
    message: "feat(u): the unit\n\n- one thing\n- another",
    trailers: ["Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"],
    changed: ["u/1.txt"],
    outside: [] as string[],
  };
  return { ...r, parent, write, input };
};

test("commit makes the commit of a unit from the message of the implementer, with the trailers", async () => {
  const { d, g, write, input, parent } = await implemented();
  await write("u/1.txt", "one\n");
  const r = tool(["commit", d], input);
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.sha).toBe(g("rev-parse", "HEAD"));
  expect(g("rev-parse", "HEAD^")).toBe(parent);
  expect(g("log", "-1", "--format=%B")).toBe(
    "feat(u): the unit\n\n- one thing\n- another\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>\nRound-Unit: U-1",
  );
  expect(g("show", "--name-only", "--format=", "HEAD")).toBe("u/1.txt");
  expect(g("status", "--porcelain")).toBe("");
  // a second call finds the commit of the unit and makes none
  const again = tool(["commit", d], input);
  expect(again.ok).toBe(true);
  expect(again.sha).toBe(r.sha);
  expect(g("rev-parse", "HEAD")).toBe(r.sha);
});

test("commit takes the paths that the implementer declared outside the files of the unit", async () => {
  const { d, g, write, input } = await implemented();
  await write("u/1.txt", "one\n");
  await write("docs/note.md", "note\n");
  const r = tool(["commit", d], { ...input, outside: ["docs/note.md"] });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(g("show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual([
    "docs/note.md",
    "u/1.txt",
  ]);
});

test("commit refuses a path that nobody reported, names it, and commits nothing", async () => {
  const { d, g, write, input } = await implemented();
  await write("u/1.txt", "one\n");
  await write("u/stray.txt", "stray\n");
  const head = g("rev-parse", "HEAD");
  const r = tool(["commit", d], input);
  expect(r.ok).toBe(false);
  expect(r.undeclared).toEqual(["u/stray.txt"]);
  expect(g("rev-parse", "HEAD")).toBe(head);
  expect(g("diff", "--cached", "--name-only")).toBe("");
});

test("commit refuses when none of the reported paths has a change", async () => {
  const { d, g, write, input } = await implemented();
  await write("u/other.txt", "x\n");
  const r = tool(["commit", d], input);
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/none of the reported paths has a change/);
  expect(g("status", "--porcelain")).toBe("?? u/other.txt");
});

test("commit takes the commit that the implementer made itself back, and says so", async () => {
  const { d, g, write, input, parent } = await implemented();
  await write("u/1.txt", "one\n");
  g("add", ".");
  g("commit", "-qm", "the implementer's own commit");
  const r = tool(["commit", d], input);
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.headMoved).toBe(true);
  expect(g("rev-parse", "HEAD^")).toBe(parent);
  expect(g("log", "-1", "--format=%s")).toBe("feat(u): the unit");
});

test("commit refuses an empty message and a title that is a fixup, and leaves the worktree alone", async () => {
  const { d, g, write, input } = await implemented();
  await write("u/1.txt", "one\n");
  expect(tool(["commit", d], { ...input, message: " \n" }).errors.join()).toMatch(
    /message is empty/,
  );
  expect(tool(["commit", d], { ...input, message: "fixup! x" }).errors.join()).toMatch(/fixup/);
  expect(g("status", "--porcelain")).toBe("?? u/1.txt");
});

test("commit does not repeat a trailer that the message has", async () => {
  const { d, g, write, input } = await implemented();
  await write("u/1.txt", "one\n");
  const r = tool(["commit", d], {
    ...input,
    message: `${input.message}\n\nRound-Unit: U-1\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`,
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  const body = g("log", "-1", "--format=%B");
  expect(body.match(/Round-Unit/g)).toHaveLength(1);
  expect(body.match(/Co-Authored-By/g)).toHaveLength(1);
});

test("settle fails when the formatters before it failed, after it settled what they left", async () => {
  const { d, g, base, edit } = await folded();
  await edit("u/1.txt", "formatted\n");
  const out = JSON.parse(
    (() => {
      try {
        return execFileSync("node", [TOOL, "settle", d], {
          input: JSON.stringify({ base }),
          encoding: "utf8",
          env: { ...process.env, FORMAT_EXIT: "2" },
        });
      } catch (e) {
        return (e as { stdout: string }).stdout;
      }
    })(),
  );
  expect(out.ok).toBe(false);
  expect(out.errors.join()).toMatch(/the formatters failed with exit 2/);
  // what the formatters left is in its commit all the same
  expect(g("status", "--porcelain")).toBe("");
  expect(g("show", "HEAD~2:u/1.txt")).toBe("formatted");
});

/** Three commits of one batch, made as the commit tool makes them. */
const inBatch = async (stamp = true) => {
  const r = await repo();
  const parent = await r.commit("before", ["u/0.txt"]);
  const mk = (n: number) => `step ${n}${stamp ? `\n\nRound-Unit: U${n}` : ""}`;
  const c1 = await r.commit(mk(1), ["u/1.txt"]);
  const c2 = await r.commit(mk(2), ["u/2.txt"]);
  const c3 = await r.commit(mk(3), ["u/3.txt"]);
  const batch = [1, 2, 3].map((n) => ({
    unit: `U${n}`,
    files: [`u/${n}.txt`],
    changed: [`u/${n}.txt`],
  }));
  return { ...r, parent, c1, c2, c3, batch };
};

test("batch passes the commits of a batch in a row and prints each unit with its commit", async () => {
  const { d, parent, c1, c2, c3, batch } = await inBatch();
  const r = tool(["batch", d], { parent, batch });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.units.map((u: { unit: string; new: string }) => [u.unit, u.new])).toEqual([
    ["U1", c1],
    ["U2", c2],
    ["U3", c3],
  ]);
  expect(r.sha).toBe(c3);
});

test("batch names the unit in a commit that has no trailer", async () => {
  const { d, g, parent, batch } = await inBatch(false);
  const r = tool(["batch", d], { parent, batch });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(
    g(
      "log",
      "--reverse",
      "--format=%(trailers:key=Round-Unit,valueonly)",
      `${parent}..HEAD`,
    ).replace(/\n+/g, ","),
  ).toBe("U1,U2,U3");
  expect(g("rev-parse", "HEAD")).toBe(r.sha);
  expect(g("rev-parse", "lane/v/L")).toBe(r.sha);
});

test("batch refuses a count of commits that is not the count of the units", async () => {
  const { d, parent, batch } = await inBatch();
  const r = tool(["batch", d], { parent, batch: batch.slice(0, 2) });
  expect(r.errors.join()).toMatch(/holds 3 commits, the batch has 2 units/);
});

test("batch refuses a commit that names another unit, and one that touches none of its files", async () => {
  const { d, parent, batch } = await inBatch();
  const swapped = [batch[1]!, batch[0]!, batch[2]!];
  expect(tool(["batch", d], { parent, batch: swapped }).errors.join()).toMatch(
    /expected to be that of U2, but it names U1/,
  );
  const other = batch.map((b) => ({ ...b }));
  other[2]!.files = ["u/other.txt"];
  other[2]!.changed = [];
  expect(tool(["batch", d], { parent, batch: other }).errors.join()).toMatch(
    /U3 touches none of its files/,
  );
});

test("batch refuses a fixup commit left in the batch, and a worktree that is not clean", async () => {
  const { d, g, parent, batch } = await inBatch();
  await writeFile(path.join(d, "u/2.txt"), "changed\n");
  expect(tool(["batch", d], { parent, batch }).errors.join()).toMatch(/the worktree is not clean/);
  g("add", ".");
  g("commit", "-q", "--fixup=HEAD~1");
  const r = tool(["batch", d], {
    parent,
    batch: [...batch, { unit: "U4", files: [], changed: [] }],
  });
  expect(r.errors.join()).toMatch(/fixup/);
});

test("batch refuses a path that a commit deletes outside its files and what it reported", async () => {
  const { d, g, parent, batch } = await inBatch();
  g("rm", "-q", "u/0.txt");
  g("commit", "-qm", "step 4\n\nRound-Unit: U3", "--amend", "--no-edit");
  const r = tool(["batch", d], { parent, batch });
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/U3 deletes 1 paths outside/);
  expect(r.truncated).toBe(true);
});

test("verify takes the branch from its input, and from a pair of arguments that a runner quoted together", async () => {
  const { d, o1, g } = await repaired();
  g("rebase", "-q", o1);
  const input = {
    base: "main",
    units: [{ unit: "U2", old: "x", subject: "u2" }],
    known: ["U1", "U2"],
  };
  // the branch in the input, none among the arguments
  const named = tool(["verify", d], { ...input, branch: "lane/v/M", units: [], contains: [] });
  expect(named.errors.join()).not.toMatch(/usage/);
  // "<worktree> <branch>" as one argument
  const quoted = tool(["verify", `${d} lane/v/M`], { ...input, units: [], contains: [] });
  expect(quoted.errors.join()).not.toMatch(/usage/);
});

test("verify takes a fork line whose picked commits sit above the unit that it forks from", async () => {
  const { o2, commit, verify } = await repaired();
  // U2 is the unit of the lane that the line forks from, and the line has no commit of its own yet
  const picked = await commit("p\n\nRound-Unit: P1", ["p/1.txt"]);
  const more = {
    units: [{ unit: "U2", old: o2, subject: "u2" }],
    contains: [{ unit: "P1", old: picked, subject: "p" }],
    known: ["U2", "P1"],
    tip: "",
    head: o2,
  };
  const r = verify(more);
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(r.head).toBe(picked);
  // a head that no record names is still refused
  await commit("stray\n\nRound-Unit: U1", ["u/1.txt"]);
  expect(verify(more).errors.join()).toMatch(/the head is not the recorded/);
});

test("fixup writes the new message of a commit, keeps its trailers and folds the other changes", async () => {
  const { d, g, commit } = await repo();
  const base = g("rev-parse", "HEAD");
  const one = await commit("one\n\nold body\n\nCo-Authored-By: a <a@x>\nRound-Unit: U1", [
    "u/1.txt",
  ]);
  await commit("two\n\nRound-Unit: U2", ["u/2.txt"]);
  await writeFile(path.join(d, "u/1.txt"), "fixed\n");
  const r = tool(["fixup", d], {
    base,
    changes: [{ commit: one, paths: ["u/1.txt"] }],
    messages: [{ commit: one, message: "one\n\n- new body\n\nRound-Unit: U1" }],
  });
  expect(r.ok, JSON.stringify(r.errors)).toBe(true);
  expect(g("log", "-1", "--format=%B", "HEAD^")).toBe(
    "one\n\n- new body\n\nCo-Authored-By: a <a@x>\nRound-Unit: U1",
  );
  expect(g("show", "HEAD^:u/1.txt")).toBe("fixed");
  expect(g("log", "--format=%s", `${base}..HEAD`)).toBe("two\none");
});

test("fixup refuses a new message for a commit outside the range", async () => {
  const { d, g, commit } = await repo();
  const outside = g("rev-parse", "HEAD");
  await commit("one\n\nRound-Unit: U1", ["u/1.txt"]);
  const r = tool(["fixup", d], {
    base: outside,
    changes: [],
    messages: [{ commit: outside, message: "x" }],
  });
  expect(r.ok).toBe(false);
  expect(r.errors.join()).toMatch(/is not in the range/);
});
