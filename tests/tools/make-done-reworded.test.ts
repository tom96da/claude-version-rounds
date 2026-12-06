// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// A-2 was committed as "two", reviewed, reworded and folded (its sha and subject changed), and the
// run stopped before the record. The journal knows the old subject.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/make-done.mjs");
const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "make-done-reword-")));
const repo = path.join(dir, "repo");
const git = (...a: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
    encoding: "utf8",
  }).trim();
const commit = async (subject: string, file: string) => {
  await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
  await fs.appendFile(path.join(repo, file), `${subject}\n`);
  git("add", file);
  git("commit", "-q", "-m", subject);
  return git("rev-parse", "HEAD");
};
await fs.mkdir(repo);
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "base");
git("switch", "-q", "-c", "lane/v/W1");
const one = await commit("one", "mods/a1/lib.rs");
const two = await commit("two (reworded)", "mods/a2/lib.rs");
git("switch", "-q", "main");

const unit = (id: string, title: string, files: string[]) => ({
  id,
  lane: "W1",
  kind: "commit",
  title,
  files,
});
const write = async (name: string, units: object[], lines: object[]) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, JSON.stringify({ version: "v", units }));
  const journal = path.join(dir, `${name}.jsonl`);
  await fs.writeFile(journal, lines.map((l) => JSON.stringify(l)).join("\n"));
  return JSON.parse(
    execFileSync("node", [TOOL, file, repo, "--journal", journal], { encoding: "utf8" }),
  ) as {
    done: Record<string, { sha: string; subject: string; at?: string }>;
    notes: string[];
  };
};
const finishedA1 = [
  { type: "started", key: "r1", label: "record A-1" },
  { type: "result", key: "r1", result: { ok: true, sha: "stale", subject: "one" } },
  { type: "started", key: "c1", label: "clean A-1" },
  { type: "result", key: "c1", result: { ok: true, stop: false } },
];
/** A-2 committed with the subject "two", and its review began (no tip, no checks). */
const committedA2 = [
  { type: "started", key: "m2", label: "commit A-2" },
  { type: "result", key: "m2", result: { ok: true, message: "two\n\nbody" } },
];

test("a commit whose subject changed is found by its parent and its files", async () => {
  const r = await write(
    "found.json",
    [unit("A-1", "one", ["mods/a1/lib.rs"]), unit("A-2", "two", ["mods/a2"])],
    [...finishedA1, ...committedA2],
  );
  expect(r.done["A-1"]?.sha).toBe(one);
  expect(r.done["A-2"]).toMatchObject({ sha: two, subject: "two (reworded)", at: "review" });
  expect(r.notes.join("\n")).toContain(
    'A-2: its commit was found by its parent and its files, as the subject changed from "two" to "two (reworded)"',
  );
});

test("a commit that changes no file of the unit is not taken for it", async () => {
  const r = await write(
    "other.json",
    [unit("A-1", "one", ["mods/a1/lib.rs"]), unit("A-2", "two", ["mods/other"])],
    [...finishedA1, ...committedA2],
  );
  expect(r.done["A-2"]).toBeUndefined();
  expect(r.notes.join("\n")).toContain("A-2: no commit of lane/v/W1 has the subject");
});

test("a unit without files in the table is not found that way", async () => {
  const r = await write(
    "nofiles.json",
    [
      unit("A-1", "one", ["mods/a1/lib.rs"]),
      { id: "A-2", lane: "W1", kind: "commit", title: "two" },
    ],
    [...finishedA1, ...committedA2],
  );
  expect(r.done["A-2"]).toBeUndefined();
});
