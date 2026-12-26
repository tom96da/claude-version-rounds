// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// mkwt.sh on a throwaway repository: what a failed setup leaves behind.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, expect, test } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "../../plugin/skills/implement/mkwt.sh");
const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const setup = async (body: string) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "mkwt-")));
  dirs.push(root);
  const repo = path.join(root, "repo");
  const g = (...a: string[]) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
      encoding: "utf8",
    }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  await writeFile(path.join(repo, "a.txt"), "a\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  const script = path.join(root, "setup.sh");
  await writeFile(script, body);
  const make = (...more: string[]) =>
    spawnSync("bash", [SCRIPT, repo, root, script, "v", "L", "main", ...more], {
      encoding: "utf8",
    });

  return { root, repo, g, make };
};

test("a setup that fails takes back the worktree and the branch that it made, so a second try starts clean", async () => {
  const { root, g, make } = await setup("exit 1\n");
  const first = make();
  expect(first.status).toBe(1);
  expect(existsSync(path.join(root, "wt/L"))).toBe(false);
  expect(g("branch", "--list", "lane/v/L")).toBe("");
  // the setup now succeeds: nothing in the way, and it runs
  await writeFile(path.join(root, "setup.sh"), 'touch "$2/ready"\n');
  const second = make();
  expect(second.status).toBe(0);
  expect(existsSync(path.join(root, "wt/L/ready"))).toBe(true);
});

test("a setup that fails on a branch that was there before leaves the branch", async () => {
  const { root, g, make } = await setup("exit 1\n");
  g("branch", "lane/v/L", "main");
  expect(make().status).toBe(1);
  expect(existsSync(path.join(root, "wt/L"))).toBe(false);
  expect(g("branch", "--list", "lane/v/L")).toContain("lane/v/L");
});
