// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import { cleanupCommands, expectEveryImplementCheck, stepJson } from "./checks.ts";
import { dead, isHeavy, labels, promptOf, way, callOf } from "./facts.ts";
import { REPO, removeTemps, runImplement } from "./support.ts";
import type { ImplementArgs, Table } from "./support.ts";

afterAll(removeTemps);

test("every prompt takes its places from the input", async () => {
  const table = JSON.parse(
    JSON.stringify(JSON.parse(await Bun.file(`${REPO}/units.json`).text())).replaceAll(
      REPO,
      "/r/oot",
    ),
  ) as Table;
  const run = await runImplement({
    table,
    places: {
      root: "/r/oot",
      outDir: "out/v",
      flowDir: "/r/oot/flow",
      toolsDir: "tools",
      goal: "out/v/GOAL.md",
    },
  });
  expectEveryImplementCheck(run);
  expect(
    run.calls.some((c) =>
      c.prompt.includes("node /r/oot/tools/check-reads.mjs /r/oot <<'READS_JSON'"),
    ),
  ).toBe(true);
  expect(run.calls.filter((c) => c.prompt.includes(REPO)).map((c) => c.label)).toEqual([]);
  expect(run.calls.find((c) => c.label === "check units.json")?.prompt).toContain(
    "node /r/oot/tools/check-units.mjs /r/oot/out/v/units.json /r/oot",
  );
  const mkwt = [
    "bash",
    "/r/oot/flow/mkwt.sh",
    "/r/oot",
    run.runDir,
    "/r/oot/tools/setup.sh",
    table.version,
  ].join(" ");
  expect(
    run.calls
      .filter((c) => c.label.startsWith("worktree "))
      .filter((c) => (stepJson(c).command as string[]).slice(0, 6).join(" ") !== mkwt)
      .map((c) => c.label),
  ).toEqual([]);
  expect(run.calls.map((c) => c.prompt).join("\n")).toContain("/r/oot/out/v/DECISIONS.md");
});

describe("an input that misses a place or a value stops the run before any agent", () => {
  const stops = async (edit: (a: ImplementArgs) => void, message: RegExp) => {
    const run = await runImplement({ edit });
    expect(run.error?.message).toMatch(message);
    expect(run.calls).toEqual([]);
  };

  test("without flowDir", () =>
    stops((a) => {
      delete (a as Partial<ImplementArgs>).flowDir;
    }, /args\.flowDir is required/));
  test("without toolsDir", () =>
    stops((a) => {
      delete (a as Partial<ImplementArgs>).toolsDir;
    }, /args\.toolsDir is required/));
  test("without a nonce", () =>
    stops((a) => {
      delete a.nonce;
    }, /args\.nonce is required/));
  test("with a design without its chapter", () =>
    stops((a) => {
      const last = a.designs.at(-1);
      if (last) last.chapter = "";
    }, /has no chapter in args\.designs/));
  test("with maxUnits 0", () =>
    stops((a) => (a.maxUnits = 0), /args\.maxUnits is a whole number of at least 1/));
  test("with maxAgents 0", () =>
    stops((a) => (a.maxAgents = 0), /^maxAgents is a whole number of at least 1/));
  test("with maxExec 1.5", () =>
    stops((a) => (a.maxExec = 1.5), /^maxExec is a whole number of at least 1/));
  test("with maxExec above maxAgents", () =>
    stops((a) => {
      a.maxAgents = 2;
      a.maxExec = 3;
    }, /^maxExec \(3\) is above maxAgents \(2\)$/));
});

test("a unit that only comes after a skipped unit still runs", async () => {
  const table = JSON.parse(await Bun.file(`${REPO}/units.json`).text()) as Table & {
    units: Array<{ needs: string[]; after?: string[] }>;
  };
  for (const u of table.units)
    if (u.needs.includes("M-0")) {
      u.needs = u.needs.filter((n) => n !== "M-0");
      u.after = ["M-0"];
    }
  const run = await runImplement({ table, rules: dead("impl A-1") });
  expectEveryImplementCheck(run);
  expect(way(run, "M-0")).toBe("skip");
  expect(labels(run)).not.toContain("impl M-0");
  expect(run.out?.blockedUnits.map((b) => b.unit)).not.toContain("B-1");
  expect(run.out?.failedUnits.map((f) => f.unit)).not.toContain("B-1");
});

test("benchAlone runs the bench with no other heavy job", async () => {
  const run = await runImplement({ args: { benchAlone: true } });
  expectEveryImplementCheck(run);
  const bench = run.calls.filter((c) => c.label.startsWith("bench "));
  const beside = run.calls.filter(
    (c) => isHeavy(c) && bench.some((b) => b !== c && c.start < b.end && b.start < c.end),
  );
  expect(beside.map((c) => c.label)).toEqual([]);
  expect(cleanupCommands(run).length).toBeGreaterThan(0);
});

test("benchAlone in the project file runs the bench with no other heavy job", async () => {
  const run = await runImplement({
    edit: (a) => {
      a.project.benchAlone = true;
    },
  });
  expectEveryImplementCheck(run);
  expect(promptOf(run, "impl A-1")).not.toContain("taskset");
  const input = await runImplement({
    args: { benchAlone: false },
    edit: (a) => {
      a.project.benchAlone = true;
    },
  });
  expect(promptOf(input, "impl A-1")).toContain("taskset");
});

test("the branch of the project file is where the lanes start from, and the input wins", async () => {
  const run = await runImplement({
    edit: (a) => {
      a.project.base = "trunk";
    },
  });
  expectEveryImplementCheck(run);
  expect((stepJson(callOf(run, "worktree WA")).command as string[]).slice(-2)).toEqual([
    "WA",
    "trunk",
  ]);
  const input = await runImplement({
    args: { base: "dev" },
    edit: (a) => {
      a.project.base = "trunk";
    },
  });
  expect((stepJson(callOf(input, "worktree WA")).command as string[]).slice(-2)).toEqual([
    "WA",
    "dev",
  ]);
});
