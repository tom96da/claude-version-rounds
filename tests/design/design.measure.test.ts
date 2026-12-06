// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import type { Rule } from "../support/runtime.ts";
import { expectEveryDesignCheck } from "./checks.ts";
import { runDesign } from "./support.ts";

test("a pass that answers is followed by another pass", async () => {
  const run = await runDesign({
    rules: [{ on: /^measure A g[12]$/, reply: { answered: 1, resultFile: "measure-results.md" } }],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "measure A g3")).toBe(true);
});

describe("the bound of the measurement loop", () => {
  /** Every pass answers, so only the bound ends a loop; the passes of all rounds are counted. */
  const answering: Rule = { on: /^measure A g\d+$/, reply: { answered: 1, resultFile: "m.md" } };
  const passes = async (args: NonNullable<Parameters<typeof runDesign>[0]>["args"]) => {
    const run = await runDesign({ rules: [answering], args });
    expectEveryDesignCheck(run);
    return run.calls.filter((c) => /^measure A g\d+$/.test(c.label)).length;
  };
  const project = (measureLoopMax: number) => ({
    measureLoopMax,
    askKinds: { design: ["test platform"] },
  });

  test("is read from the project file as it is from the input", async () => {
    const one = await passes({ measureLoopMax: 1 });
    const two = await passes({ measureLoopMax: 2 });
    expect(two).toBeGreaterThan(one);
    expect(await passes({ project: project(1) })).toBe(one);
    expect(await passes({ project: project(2) })).toBe(two);
  });

  test("is the one of the input when both set it", async () => {
    expect(await passes({ measureLoopMax: 1, project: project(2) })).toBe(
      await passes({ measureLoopMax: 1 }),
    );
  });
});

test("a request that needs a real keyboard goes to the handout", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^measure A g1$/,
        reply: {
          answered: 0,
          notMeasured: [{ id: "R1", why: "needs a real keyboard", handout: true }],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.out?.handout?.map((r) => `${r.design}:${r.id}`)).toEqual(["A:R1"]);
  expect(run.calls.filter((c) => c.label === "handout")).toHaveLength(1);
});

test("a request that could not run is decided provisionally without a handout", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^measure B g1$/,
        reply: {
          answered: 0,
          notMeasured: [{ id: "R2", why: "the page did not load", handout: false }],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "handout")).toBe(false);
  expect(run.out?.decisions?.filter((d) => d.kind === "unmeasurable")).toHaveLength(1);
});

test("an apply of a measurement that fails twice is decided as a failure", async () => {
  const run = await runDesign({ rules: [{ on: /^apply measure A g1( retry)?$/, reply: null }] });
  expectEveryDesignCheck(run);
  expect(run.calls.filter((c) => c.label === "apply measure A g1 retry")).toHaveLength(1);
});
