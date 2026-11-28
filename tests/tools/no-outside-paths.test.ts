// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The workflows run from their own directory and the places of their input, so no file names a
// fixed place of the project. The skills, the generic role files, the scripts and the tools name
// no term of one project, since a project's rules fill the slots and its project file gives the
// values and the tools that run. The fixtures of the mocks are made-up inputs, so they name no term
// of this project either.

import fs from "node:fs/promises";
import path from "node:path";

import { expect, test } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SELF = import.meta.filename;
const SKIP = new Set(["node_modules", ".git"]);
const FIXED_PLACES = [
  /\/workspaces\//,
  // a project path under tmp/ (not the system /tmp/), written plainly or after a root such as
  // ${REPO}, this folder included
  /(?<![\w./-])tmp\//,
  /\$\{[^}]*\}\/tmp\//,
  /impl-round-v2\.md|design-round-next\.md|\bOPEN\.md|\bCURRENT\.md|\bHANDOFF\.md|pin-tests|bench-v0\./,
];
const PROJECT_TERMS =
  /\binca\b|inca-|incajs|\bcrates?\b|\bmbx\b|\bcargo\b|\bpnpm\b|playwright|chromium|\bchrome\b|\bgpui\b|rquickjs|quickjs|\bvue\b|\bvite\b|\bMac\b|macos|coderabbit|oxlint|oxfmt|vitest|xvfb|\brust\b|clippy|devcontainer|handbook\/|xauth|\bnvm\b|\bbun\b|\/tmp\/claude|\bthe host\b/i;

// a term of this project that only a script or a tool would carry: a path, a file or a value of
// the project file
const SCRIPT_TERMS =
  /\bspecs\/|["']NOTICE["']|third_party|Web standard|bundle\.js|RUSTFLAGS|CARGO_|\/tmp\/inca|int-checks\.sh|bench-build\.sh|bench-run\.sh/;

const walk = async (dir: string) =>
  (await fs.readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .filter(
      (f) =>
        f !== SELF &&
        !path
          .relative(dir, f)
          .split(path.sep)
          .some((s) => SKIP.has(s)),
    );
const hits = async (files: string[], patterns: RegExp[]) => {
  const out: string[] = [];
  for (const f of files)
    for (const [i, l] of (await fs.readFile(f, "utf8")).split("\n").entries())
      if (patterns.some((r) => r.test(l)))
        out.push(`${path.relative(ROOT, f)}:${i + 1}: ${l.trim().slice(0, 120)}`);
  return out;
};
const script = (f: string) => /\.(m?js|sh)$/.test(f);
const fixture = (f: string) => path.relative(ROOT, f).split(path.sep).includes("fixtures");
const generic = (f: string) =>
  /(^|\/)(SKILL\.md|roles\/[^/]+\.md|GOAL\.template\.md)$/.test(path.relative(ROOT, f));

test("no file of the workflows names a fixed place of the project", async () => {
  expect(await hits(await walk(ROOT), FIXED_PLACES)).toEqual([]);
});

test("the skills and the generic role files name no term of this project", async () => {
  const files = (await walk(ROOT)).filter(generic);
  expect(files.length).toBeGreaterThan(20);
  expect(await hits(files, [PROJECT_TERMS])).toEqual([]);
});

test("the scripts and the tools of the workflows name no term of this project", async () => {
  const files = (await walk(ROOT)).filter(script);
  // the bundles, the tools and the scripts of the skills
  expect(files.length).toBeGreaterThanOrEqual(9);
  expect(await hits(files, [PROJECT_TERMS, SCRIPT_TERMS])).toEqual([]);
});

test("the fixtures of the mocks name no term of this project", async () => {
  const files = (await walk(ROOT)).filter(fixture);
  expect(files.length).toBeGreaterThan(5);
  expect(await hits(files, [PROJECT_TERMS])).toEqual([]);
});
