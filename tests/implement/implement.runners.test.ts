// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import { expectEveryImplementCheck } from "./checks.ts";
import { asking, callOf, firstOfEach, labels, unitJson } from "./facts.ts";
import { removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

test("a guard that prints no JSON is unresolved and refuses nothing", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^guard (?!start$)/,
        nth: 1,
        reply: { ok: false, notRun: true, errors: ["node: not found"] },
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(run.out?.refusedOperations ?? []).toEqual([]);
  expect(
    run.out?.unresolved.some((x) => x.id === "(guard)" && /node: not found/.test(x.reason)),
  ).toBe(true);
});

describe("the guard watches the protected branches only, since the user works in the repository", () => {
  const protectedOf = async (project?: Record<string, unknown>) => {
    const run = await runImplement({ project });
    return (unitJson(callOf(run, "guard start")) as { protect: string[] }).protect;
  };

  test("by the names main, release/* and develop, and the base of the run", async () => {
    expect(await protectedOf()).toEqual(["main", "release/*", "develop"]);
    expect(await protectedOf({ base: "trunk" })).toEqual(["trunk", "main", "release/*", "develop"]);
  });

  test("by the names that the project file gives, and the base of the run", async () => {
    expect(await protectedOf({ protectedBranches: ["stable", "v*"] })).toEqual([
      "main",
      "stable",
      "v*",
    ]);
  });
});

describe("a runner and the decision agent", () => {
  test("that give no answer once use the answer of their retry", async () => {
    const run = await runImplement({
      rules: [
        firstOfEach(/^(tip A-1|decide \S+ \d+)$/, null),
        { on: /^impl A-1$/, nth: 1, reply: asking("q?") },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toEqual(
      expect.arrayContaining(["tip A-1 retry", "decide A-1 0 retry", "record A-1"]),
    );
    expect(labels(run)).not.toContain("consult A-1");
  });

  test("that give no answer twice go to a provisional decision and a consultation", async () => {
    const run = await runImplement({
      rules: [
        firstOfEach(/^(tip A-1|decide \S+ \d+)( retry)?$/, null),
        { on: /^impl A-1$/, nth: 1, reply: asking("q?") },
      ],
    });
    expectEveryImplementCheck(run);
    expect(
      run.ledgerInputs.some((x) => x.label === "ledger A-1" && x.input.entry.provisional),
    ).toBe(true);
    expect(labels(run)).toEqual(
      expect.arrayContaining(["tip A-1 retry", "decide A-1 0 retry", "consult A-1"]),
    );
    expect(
      run.out?.reportAfterwards.some(
        (d) => d.unit === "A-1" && d.reportAfterwards.includes("provisional"),
      ),
    ).toBe(true);
  });
});
