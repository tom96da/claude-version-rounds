// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each test runs a mode of step.mjs on a small repository in a temporary directory.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/step.mjs");
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "step-")));
afterAll(() => fs.rm(root, { recursive: true, force: true }));

const step = (mode: string, input: unknown) => {
  const r = spawnSync("node", [TOOL, mode], { input: JSON.stringify(input), encoding: "utf8" });
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!) as Record<string, any>;
};
let n = 0;
const repo = async () => {
  const d = path.join(root, `r${++n}`);
  await fs.mkdir(d);
  const g = (...a: string[]) =>
    execFileSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
      encoding: "utf8",
    }).trim();
  g("init", "-q", "-b", "main");
  const commit = async (message: string, file: string) => {
    await fs.writeFile(path.join(d, file), `${message}\n`);
    g("add", "-A");
    g("commit", "-q", "-m", message);
    return g("rev-parse", "HEAD");
  };
  await commit("base", "a.txt");
  return { d, g, commit };
};

test("copy, append and advice write the file they are given and nothing else", async () => {
  const from = path.join(root, "FEEDBACK.md");
  await fs.writeFile(from, "f\n");
  expect(step("copy", { from, to: path.join(root, "feedback/A.md") })).toMatchObject({ ok: true });
  expect(await fs.readFile(path.join(root, "feedback/A.md"), "utf8")).toBe("f\n");
  expect(step("copy", { from: path.join(root, "none"), to: from }).ok).toBe(false);
  const file = path.join(root, "rescued/notice.md");
  step("append", { file, text: "one" });
  step("append", { file, text: "two" });
  expect(await fs.readFile(file, "utf8")).toBe("one\ntwo\n");
  const advice = path.join(root, "ADVICE.md");
  const fields = ["unit", "question"];
  step("advice", { file: advice, fields, entry: { unit: "A-1", question: "q" } });
  step("advice", { file: advice, fields, entry: { unit: "A-2", question: "r" } });
  expect(await fs.readFile(advice, "utf8")).toContain("## A2\nunit: A-2\nquestion: r\n");
});

test("head, resume and tip read the head of a worktree", async () => {
  const { d, g, commit } = await repo();
  const base = g("rev-parse", "HEAD");
  const sha = await commit("one", "b.txt");
  expect(step("head", { wt: d })).toMatchObject({ ok: true, sha });
  expect(step("resume", { wt: d, sha })).toMatchObject({ ok: true, sha: base, detail: ["b.txt"] });
  expect(step("resume", { wt: d, sha: base }).ok).toBe(false);
  expect(step("tip", { wt: d })).toMatchObject({ ok: true, note: `${sha}\none`, detail: [] });
  await fs.writeFile(path.join(d, "c.txt"), "c\n");
  expect(step("tip", { wt: d }).detail).toEqual(["?? c.txt"]);
  await commit("fixup! one", "c.txt");
  expect(step("tip", { wt: d }).ok).toBe(false);
});

test("ref, switch and detach move nothing when the worktree is not clean", async () => {
  const { d, g, commit } = await repo();
  g("branch", "other");
  await commit("one", "b.txt");
  expect(step("ref", { wt: d, name: "refs/rounds/v/stage/P-1" }).ok).toBe(true);
  expect(g("rev-parse", "refs/rounds/v/stage/P-1")).toBe(g("rev-parse", "HEAD"));
  await fs.writeFile(path.join(d, "x.txt"), "x\n");
  const kept = step("switch", { wt: d, branch: "other" });
  expect(kept.ok).toBe(false);
  expect(kept.note).toContain("x.txt");
  await fs.rm(path.join(d, "x.txt"));
  expect(step("switch", { wt: d, branch: "other" }).ok).toBe(true);
  expect(step("detach", { wt: d, branch: "main" }).ok).toBe(true);
  expect(g("rev-parse", "--abbrev-ref", "HEAD")).toBe("HEAD");
});

test("exists names what is missing or empty", async () => {
  const a = path.join(root, "one");
  await fs.writeFile(a, "1");
  await fs.writeFile(path.join(root, "empty"), "");
  const r = step("exists", { files: [a, path.join(root, "empty"), path.join(root, "none")] });
  expect(r.ok).toBe(false);
  expect(r.note).toContain("empty");
  expect(r.note).toContain("none");
  expect(step("exists", { files: [a] }).ok).toBe(true);
});

test("log gives the commits of each branch of a chain, above the one before", async () => {
  const { d, g, commit } = await repo();
  g("switch", "-q", "-c", "p1");
  const one = await commit("one\n\nbody", "b.txt");
  g("switch", "-q", "-c", "p2");
  const two = await commit("two", "c.txt");
  const r = step("log", { repo: d, base: "main", branches: ["p1", "p2"] });
  expect(r.prs).toEqual([
    { branch: "p1", commits: [{ sha: one, message: "one\n\nbody" }] },
    { branch: "p2", commits: [{ sha: two, message: "two" }] },
  ]);
});

test("gather reads the state of each lane, and remove runs the commands it is given", async () => {
  const { d, g, commit } = await repo();
  const wt = path.join(root, `run${n}/wt/L`);
  g("worktree", "add", "-q", "-b", "lane/v/L", wt);
  const inLane = (...a: string[]) =>
    execFileSync("git", ["-C", wt, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
      encoding: "utf8",
    }).trim();
  await fs.writeFile(path.join(wt, "z.txt"), "z\n");
  inLane("add", "-A");
  inLane("commit", "-q", "-m", "z\n\nRound-Unit: A-1");
  await commit("m", "m.txt");
  const sha = inLane("rev-parse", "HEAD");
  const r = step("gather", {
    repo: d,
    root: path.join(root, `run${n}`),
    version: "v",
    into: "main",
    lanes: ["L"],
  });
  expect(r.lanes).toEqual([
    { name: "L", status: "", cherry: `+ ${sha}`, plus: [{ sha, unit: "A-1" }] },
  ]);
  const removed = step("remove", {
    repo: d,
    commands: [
      `git worktree remove --force ${wt}`,
      "git branch -D lane/v/none",
      "git branch -D lane/v/L",
    ],
  });
  expect(removed.kept).toHaveLength(1);
  expect(removed.kept[0].reason).toContain("none");
  expect(g("branch", "--list", "lane/*")).toBe("");
});

test("checks waits for the DONE line of a run that it starts", async () => {
  const out = path.join(root, "chk");
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, "c1.out"), "old\nDONE\n");
  const start = `printf 'step a\\nDONE\\n' > ${out}/c1.out`;
  const r = step("checks", {
    repo: root,
    file: `${out}/c1.out`,
    start,
    waitSeconds: 10,
    delaySeconds: 0,
  });
  expect(r).toMatchObject({ ok: true, done: true, summary: "step a\nDONE\n" });
  const still = step("wait", { file: `${out}/none.out`, waitSeconds: 0 });
  expect(still).toMatchObject({ done: false, summary: "" });
});
