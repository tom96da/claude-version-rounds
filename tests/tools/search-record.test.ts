// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/search-record.mjs");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "search-record-"));

const entry = (id: string, q: string, decision: string, extra = "") =>
  `## ${id}\n\n**Question** (from design H (question)): ${q}\n\n**Decision:** ${decision}\n\n**Basis:** the goal (GOAL.md:53)\n\n${extra}`;

await fs.writeFile(
  path.join(dir, "DECISIONS.md"),
  [
    entry("D1", "May the lane be rebased onto 3fa8ecf3 for publish_control_state?", "Yes, rebase."),
    entry("D2", "Should the focus ring draw through a user agent rule?", "Yes, through a UA rule."),
    "## D3 (superseded by D4)\n\n**Question** (from C-2): May the lane WC be rebased onto F-4?\n\n**Decision:** Yes, rebase WC.\n",
    entry(
      "D4",
      "Is the clone of a textarea published by publish_control_state?",
      "Yes.",
      "PROVISIONAL\n",
    ),
    "## D5\n\n**Question** (from C-2): May the lane be rebased onto 3fa8ecf3 for publish_control_state? Same again.\n\n**Decision:** same as D1: yes\n\n**Basis:** D1 (the same case; its basis holds)\n",
  ].join("\n"),
);
await fs.writeFile(
  path.join(dir, "measure-results-g1-A.md"),
  [
    "# Measure results of design A, pass g1",
    "Environment: Chromium",
    '## M1\n\nWord movement forward and backward stops at the positions below.\n\n```json\n{"zebra": [0, 3]}\n```',
    "## M2\n\nThe focus ring is drawn by the UA sheet.\n",
  ].join("\n\n"),
);

/** Runs the tool in the directory and returns what it prints. */
const search = (...args: string[]) =>
  JSON.parse(execFileSync("node", [TOOL, dir, ...args], { encoding: "utf8" })) as {
    searched: number;
    hits: { id: string; kind: string; title: string; decision?: string; provisional?: boolean }[];
    next: string;
  };

test("a question that the record answered in other words finds the earlier decision first", () => {
  const r = search(
    "--kind",
    "decisions",
    "Can the lane be rebased on 11aa22bb33 so publish_control_state exists?",
  );
  expect(r.hits[0]?.id).toBe("D1");
  expect(r.hits[0]?.title).toContain("rebased onto");
  expect(r.hits[0]?.decision).toBe("Yes, rebase.");
});

test("a hash or a decision id in the question does not decide the match", () => {
  const a = search(
    "--kind",
    "decisions",
    "rebase the lane onto deadbeef12 D130 publish_control_state",
  );
  const b = search(
    "--kind",
    "decisions",
    "rebase the lane onto 0123abcd45 D999 publish_control_state",
  );
  expect(a.hits.map((h) => h.id)).toEqual(b.hits.map((h) => h.id));
});

test("a decision that a later one supersedes is left out unless --all is given", () => {
  const q = "May the lane WC be rebased onto F-4?";
  expect(search("--kind", "decisions", q).hits.map((h) => h.id)).not.toContain("D3");
  expect(search("--kind", "decisions", "--all", q).hits.map((h) => h.id)).toContain("D3");
});

test("a short entry that is the same as another is ignored, unless --all is given", () => {
  const q = "May the lane be rebased onto 3fa8ecf3 for publish_control_state? Same again.";
  expect(search("--kind", "decisions", q).hits.map((h) => h.id)).not.toContain("D5");
  expect(search("--kind", "decisions", q).hits[0]?.id).toBe("D1");
  expect(search("--kind", "decisions", "--all", q).hits.map((h) => h.id)).toContain("D5");
});

test("a provisional decision is marked", () => {
  const r = search(
    "--kind",
    "decisions",
    "Is the clone of a textarea published by publish_control_state?",
  );
  expect(r.hits.find((h) => h.id === "D4")?.provisional).toBe(true);
});

test("the parts of a measure results file are found by their text and not by their raw data", () => {
  const r = search("--kind", "measures", "word movement forward backward positions");
  expect(r.hits[0]?.id).toBe("measure-results-g1-A.md#M1");
  expect(search("--kind", "measures", "zebra raw data").hits).toEqual([]);
});

test("a question with nothing in common finds nothing and says so", () => {
  const r = search("quantum chromodynamics lattice");
  expect(r.hits).toEqual([]);
  expect(r.next).toContain("nothing in the record matches");
});

test("--show prints an entry whole", () => {
  const out = JSON.parse(execFileSync("node", [TOOL, dir, "--show", "D2"], { encoding: "utf8" }));
  expect(out.text).toContain("**Decision:** Yes, through a UA rule.");
  const miss = spawnSync("node", [TOOL, dir, "--show", "D99"], { encoding: "utf8" });
  expect(miss.status).toBe(1);
});

test("a call without a question is refused", () => {
  expect(spawnSync("node", [TOOL, dir], { encoding: "utf8" }).status).toBe(2);
});
