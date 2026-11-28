// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The checks of unit-commit.mjs on throwaway repositories under the system's temporary directory.

import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../skills/implement/unit-commit.mjs");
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
  const { d, g, base, o1, o2, n1 } = await rebased();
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
  expect(r.units.map((u: { new: string }) => u.new)).toEqual([n1, g("rev-parse", "HEAD")]);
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
  r.g("push", "-q", "origin", "main");
  const own = { branches: ["lane/v/", "backup-"], worktrees: `${r.d}-run/` };
  const start = tool(["guard", r.d], { own }).snapshot;
  return { ...r, own, start, check: () => tool(["guard", r.d], { own, start }) };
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

test("guard refuses a moved main", async () => {
  const { g, check } = await guarded();
  g("branch", "-f", "main", "HEAD~0");
  g("switch", "-q", "main");
  await writeFile(path.join(g("rev-parse", "--show-toplevel"), "m.txt"), "m");
  g("add", ".");
  g("commit", "-qm", "on main");
  expect(check().errors.join()).toMatch(/the branch main moved from/);
});

test("guard refuses a branch made outside the run", async () => {
  const { g, check } = await guarded();
  g("branch", "feature/x");
  expect(check().errors.join()).toMatch(/the branch feature\/x was made outside the run/);
});

test("guard refuses a worktree made outside the run", async () => {
  const { d, g, check } = await guarded();
  g("worktree", "add", "-q", "--detach", `${d}-elsewhere`, "main");
  dirs.push(`${d}-elsewhere`);
  expect(check().errors.join()).toMatch(/was made outside the run/);
});

test("guard refuses a changed remote", async () => {
  const { g, commit, check } = await guarded();
  await commit("u1", ["u/1.txt"]);
  g("push", "-q", "origin", "lane/v/L");
  expect(check().errors.join()).toMatch(/ls-remote origin differs/);
});
