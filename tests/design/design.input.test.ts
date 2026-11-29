// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";
import path from "node:path";

import { mostAtOnce } from "../support/checks.ts";
import type { Call } from "../support/runtime.ts";
import { expectEveryDesignCheck } from "./checks.ts";
import { heavy, idsIn, runDesign } from "./support.ts";

const REPO = path.resolve(import.meta.dir, "../..");

test("every prompt takes its places from the input", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^write A /,
        reply: { openQuestions: [{ title: "Does the module wait for a frame?" }] },
      },
    ],
    args: {
      root: "/r/oot",
      outDir: "/r/oot/out/v",
      flowDir: "/r/oot/flow",
      toolsDir: "/r/oot/tools",
      goal: "out/v/GOAL.md",
    },
  });
  expectEveryDesignCheck(run);
  expect(run.calls.filter((c) => c.prompt.includes(REPO)).map((c) => c.label)).toEqual([]);
  expect(
    run.calls
      .filter(
        (c) =>
          c.prompt.includes("check-reads.mjs") &&
          !c.prompt.includes("node /r/oot/tools/check-reads.mjs /r/oot "),
      )
      .map((c) => c.label),
  ).toEqual([]);
  expect(run.calls.find((c) => c.label === "check units.json 1")?.prompt).toContain(
    "node /r/oot/tools/check-units.mjs /r/oot/out/v/units.json /r/oot",
  );
  const all = run.calls.map((c) => c.prompt).join("\n");
  for (const f of ["/r/oot/out/v/DECISIONS.md", "/r/oot/out/v/GOAL.md", "/r/oot/flow/roles/"])
    expect(all).toContain(f);
});

test("an input without a nonce stops the run before any agent", async () => {
  const run = await runDesign({ args: { nonce: "" } });
  expect(run.error?.message).toMatch(/args\.nonce is required/);
  expect(run.calls).toEqual([]);
});

describe("the Opus limit", () => {
  test("comes from the project file", async () => {
    const run = await runDesign({
      args: { project: { askKinds: { design: ["test platform"] }, maxOpus: 1 } },
    });
    expectEveryDesignCheck(run);
    expect(mostAtOnce(run.calls, (c) => c.model === "opus")).toBe(1);
  });

  test("of the input overrides the project file", async () => {
    const run = await runDesign({
      args: { project: { askKinds: { design: ["test platform"] }, maxOpus: 2 }, maxOpus: 1 },
    });
    expectEveryDesignCheck(run);
    expect(mostAtOnce(run.calls, (c) => c.model === "opus")).toBe(1);
  });
});

describe("the agent limits", () => {
  const role = (r: string) => (c: Call) => c.opts.role === r;

  test("maxAgents holds the agents of every role at once", async () => {
    const run = await runDesign({ args: { maxAgents: 2, maxExec: 2 } });
    expectEveryDesignCheck(run);
    expect(mostAtOnce(run.calls, () => true)).toBe(2);
  });

  test("maxExec holds the measurers at once", async () => {
    const run = await runDesign({ args: { maxExec: 1 } });
    expectEveryDesignCheck(run);
    expect(mostAtOnce(run.calls, role("measurer"))).toBe(1);
  });

  // each fixer replies only once a measurer has started after it, which a fixer that took the one
  // place of maxExec would never let happen
  test("a fixer runs beside a measurer under maxExec 1", async () => {
    const run = await runDesign({
      args: { maxExec: 1 },
      rules: ({ calls, until }) => {
        const measurerAfter = (c: Call) =>
          until(() => calls.some((m) => role("measurer")(m) && m.start > c.start));
        return [
          { on: /^review [AC] r1 /, reply: { production: [heavy(7, "the order is open")] } },
          {
            on: /^fix C r1$/,
            reply: async (c) => {
              await measurerAfter(c);
              return {
                resolutions: idsIn(c.prompt).map((id) => ({
                  id,
                  resolution: "fixed",
                  evidence: "section 1",
                })),
              };
            },
          },
          {
            on: /^apply measure A g1$/,
            reply: async (c) => {
              await measurerAfter(c);
              return {};
            },
          },
        ];
      },
    });
    expectEveryDesignCheck(run);
    expect(run.error).toBeNull();
  });
});

describe("a skip flag", () => {
  test("skipWrite reviews the existing designs without writers", async () => {
    const run = await runDesign({ args: { skipWrite: true } });
    expectEveryDesignCheck(run);
    expect(run.calls.filter((c) => /^write [A-C] /.test(c.label))).toEqual([]);
  });

  test("skipMeasure makes no measurement", async () => {
    const run = await runDesign({ args: { skipMeasure: true } });
    expectEveryDesignCheck(run);
    expect(run.calls.filter((c) => /^(measure |apply measure |handout)/.test(c.label))).toEqual([]);
  });
});
