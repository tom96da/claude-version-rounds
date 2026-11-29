// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect, test } from "bun:test";

import { expectAskRounds, expectEveryDesignCheck } from "./checks.ts";
import { heavy, runDesign } from "./support.ts";

const ask = (context: string) => ({
  asks: [{ kind: "test platform", question: "Does the test window activate on click?", context }],
});

test("an ask of the writer is served by the adviser", async () => {
  const run = await runDesign({ rules: [{ on: /^write A opus$/, reply: ask("A section 2") }] });
  expectEveryDesignCheck(run);
  expect(run.calls.find((c) => c.label === "ask A 1")?.model).toBe("opus");
});

test("an ask repeated after the advice goes to Fable with every answer so far", async () => {
  const run = await runDesign({
    rules: [
      { on: /^write A asked$/, nth: 1, reply: ask("still unclear") },
      { on: /^write A opus$/, reply: ask("A section 2") },
    ],
  });
  expectEveryDesignCheck(run);
  expectAskRounds(run);
  const last = run.calls.filter((c) => c.label === "write A asked").at(-1);
  const answers = /The adviser answered your asks[^:]*: (\[.*\])\nContinue/.exec(
    last?.prompt ?? "",
  )?.[1];
  expect(JSON.parse(answers ?? "[]")).toHaveLength(2);
});

test("asks past maxAskRounds are not served", async () => {
  const run = await runDesign({
    rules: [{ on: /^write A (opus|asked)$/, reply: ask("A section 2") }],
    args: { maxAskRounds: 1 },
  });
  expectEveryDesignCheck(run);
  expectAskRounds(run);
});

test("a fixer that asks continues and still classifies its finding", async () => {
  const run = await runDesign({
    rules: [
      { on: /^review A r1 /, reply: { production: [heavy(7)] } },
      {
        on: /^fix A r1$/,
        reply: {
          asks: [
            {
              kind: "code reading",
              question: "Where does the module set the position?",
              context: "Ar1-1",
            },
          ],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "fix A r1 asked")).toBe(true);
});
