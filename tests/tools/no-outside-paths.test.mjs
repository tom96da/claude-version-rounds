// node --test no-outside-paths.test.mjs
// The workflows run from their own directory and the places of their input: no file names a fixed place of the project,
// and the skills, the generic role files, the scripts and the tools name no term of one project (a project's rules fill the
// slots, and its project file gives the values and the tools that run).
// fixtures/ holds copies of real inputs, which are data and never read as a place.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "../..");
const SELF = new URL(import.meta.url).pathname;
const SKIP = new Set(["node_modules", "fixtures", ".git"]);
const FIXED_PLACES = [
  /\/workspaces\//,
  // a project path under tmp/ (not the system /tmp/), written plainly or after a root such as ${REPO}, this folder included
  /(?<![\w./-])tmp\//,
  /\$\{[^}]*\}\/tmp\//,
  /impl-round-v2\.md|design-round-next\.md|\bOPEN\.md|\bCURRENT\.md|\bHANDOFF\.md|pin-tests|bench-v0\./,
];
const PROJECT_TERMS =
  /\binca\b|inca-|incajs|\bcrates?\b|\bmbx\b|\bcargo\b|\bpnpm\b|playwright|chromium|\bchrome\b|\bgpui\b|rquickjs|quickjs|\bvue\b|\bvite\b|\bMac\b|macos|coderabbit|oxlint|oxfmt|vitest|xvfb|\brust\b|clippy|devcontainer|handbook\/|xauth|\bnvm\b|\bbun\b|\/tmp\/claude|\bthe host\b/i;

// a term of this project that only a script or a tool would carry: a path, a file or a value of the project file
const SCRIPT_TERMS =
  /\bspecs\/|["']NOTICE["']|third_party|Web standard|bundle\.js|RUSTFLAGS|CARGO_|\/tmp\/inca|int-checks\.sh|bench-build\.sh|bench-run\.sh/;

const walk = async (dir) =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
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
const hits = async (files, patterns) => {
  const out = [];
  for (const f of files)
    (await readFile(f, "utf8"))
      .split("\n")
      .forEach(
        (l, i) =>
          patterns.some((r) => r.test(l)) &&
          out.push(`${path.relative(ROOT, f)}:${i + 1}: ${l.trim().slice(0, 120)}`),
      );
  return out;
};
const script = (f) => /\.(m?js|sh)$/.test(f);
const generic = (f) =>
  /(^|\/)(SKILL\.md|roles\/[^/]+\.md|GOAL\.template\.md)$/.test(path.relative(ROOT, f));

test("no file of the workflows names a fixed place of the project", async () => {
  assert.deepEqual(await hits(await walk(ROOT), FIXED_PLACES), []);
});

test("the skills and the generic role files name no term of this project", async () => {
  const files = (await walk(ROOT)).filter(generic);
  assert.ok(files.length > 20, `only ${files.length} generic files found`);
  assert.deepEqual(await hits(files, [PROJECT_TERMS]), []);
});

test("the scripts and the tools of the workflows name no term of this project", async () => {
  const files = (await walk(ROOT)).filter(script);
  assert.ok(files.length > 15, `only ${files.length} scripts found`);
  assert.deepEqual(await hits(files, [PROJECT_TERMS, SCRIPT_TERMS]), []);
});
