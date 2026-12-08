// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The lane F holds F-1. The lane C is rebased onto it (C-1 sits on F-1), its fork line C+ui starts at
// C-1, and the fork line C+side is not made yet. The lane B holds a copy of F-1 that was picked
// (another sha, the same subject). The branch of PR1 holds G-1 under another subject (a PR stage
// reworded it, which its lane G does not have), and the lane E sits on that branch. The branch of PR2
// holds no commit above the base.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/make-done.mjs");
const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "make-done-cov-")));
const repo = path.join(dir, "repo");
const git = (...a: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
    encoding: "utf8",
  }).trim();
const commit = (subject: string) => {
  git("commit", "-q", "--allow-empty", "-m", subject);
  return git("rev-parse", "HEAD");
};
await fs.mkdir(repo);
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "base");
git("switch", "-q", "-c", "lane/v/F");
const f1 = commit("feat f1");
git("switch", "-q", "-c", "lane/v/C");
commit("feat c1");
git("branch", "lane/v/C+ui");
git("switch", "-q", "main");
git("switch", "-q", "-c", "lane/v/B");
git("cherry-pick", "--allow-empty", f1);
const copy = git("rev-parse", "HEAD");
commit("feat b1");
git("switch", "-q", "main");
// the lane D was rebased onto F, and its first unit is not committed yet
git("branch", "lane/v/D", f1);
git("branch", "feature/merged", "main");
git("switch", "-q", "-c", "lane/v/G");
commit("feat g1");
git("switch", "-q", "-c", "feature/p1", "main");
commit("feat g1 reworded");
git("branch", "lane/v/E");
git("switch", "-q", "main");

const unit = (id: string, lane: string, extra: object = {}) => ({
  id,
  lane,
  kind: "commit",
  title: id,
  ...extra,
});
const units = path.join(dir, "units.json");
await fs.writeFile(
  units,
  JSON.stringify({
    version: "v",
    units: [
      unit("F-1", "F"),
      unit("C-1", "C"),
      unit("C-2", "C", { branch: "ui" }),
      unit("C-3", "C", { branch: "side" }),
      unit("B-1", "B"),
      unit("D-1", "D"),
      unit("G-1", "G"),
      unit("E-1", "E"),
    ],
    prs: [
      { id: "PR1", branch: "feature/p1", units: ["G-1"] },
      { id: "PR2", branch: "feature/merged", units: ["B-1"] },
      { id: "PR3", branch: "feature/not-made", units: ["E-1"] },
    ],
  }),
);
const steps = (id: string, subject: string) => [
  { type: "started", key: `r${id}`, label: `record ${id}` },
  { type: "result", key: `r${id}`, result: { ok: true, sha: "stale", subject } },
  { type: "started", key: `c${id}`, label: `clean ${id}` },
  { type: "result", key: `c${id}`, result: { ok: true, stop: false } },
];
const journal = path.join(dir, "journal.jsonl");
await fs.writeFile(
  journal,
  [
    { type: "launched" },
    ...steps("F-1", "feat f1"),
    ...steps("C-1", "feat c1"),
    ...steps("B-1", "feat b1"),
    ...steps("G-1", "feat g1"),
  ]
    .map((l) => JSON.stringify(l))
    .join("\n"),
);
const report = JSON.parse(
  execFileSync("node", [TOOL, units, repo, "--journal", journal], { encoding: "utf8" }),
) as {
  done: Record<string, unknown>;
  covered: Record<string, string[]>;
  madeLines: string[];
  baseOf: Record<string, string>;
  notes: string[];
};

test("a lane that is rebased onto the commit of another lane holds that unit", () => {
  expect(report.done["F-1"]).toBeDefined();
  expect(report.covered["C"]).toEqual(["F-1"]);
});

test("a fork line holds what the lane held at its start, made or not", () => {
  expect(report.covered["C+ui"]).toEqual(["F-1"]);
  expect(report.covered["C+side"]).toEqual(["F-1"]);
});

test("a commit picked from another lane counts by its subject, since its sha is another", () => {
  expect(report.covered["B"]).toEqual(["F-1"]);
});

test("a line on the branch of a PR holds its units, also under another subject", () => {
  expect(report.covered["E"]).toEqual(["G-1"]);
});

test("a PR branch with nothing above the base says nothing of what a line holds", () => {
  expect(report.covered["F"]).toBeUndefined();
  expect(report.covered["C"]).toEqual(["F-1"]);
});

test("a lane holds no unit of its own lane and none that it does not contain", () => {
  expect(report.covered["F"]).toBeUndefined();
});

test("the fork lines whose branch exists are listed, the others are not", () => {
  expect(report.madeLines).toEqual(["C+ui"]);
});

test("a lane that sits on another commit than the base names it", () => {
  // C-1 sits on F-1, B-1 on the picked copy of F-1, and D has no finished unit: its head
  expect(report.baseOf["C"]).toBe(f1);
  expect(report.baseOf["B"]).toBe(copy);
  expect(report.baseOf["D"]).toBe(f1);
});

test("a lane that sits on the base names nothing", () => {
  expect(report.baseOf["F"]).toBeUndefined();
});
