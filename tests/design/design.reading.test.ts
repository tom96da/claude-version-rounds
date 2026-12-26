// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import type { Read } from "../support/runtime.ts";
import { expectEveryDesignCheck } from "./checks.ts";
import { DECIDED, runDesign } from "./support.ts";

const FAILED: Read[] = [{ file: "RULES.md", quote: "FIRSTLINE" }];
const design = (run: Awaited<ReturnType<typeof runDesign>>, letter: string) =>
  run.out?.designs?.find((d) => d.letter === letter);

describe("the reading check of the writer of A", () => {
  test("that failed is recorded and its reply used", async () => {
    const run = await runDesign({ rules: [{ on: /^write A opus$/, reply: { reads: FAILED } }] });
    expectEveryDesignCheck(run);
    expect(design(run, "A")?.readFailures?.map((f) => f.label)).toEqual(["write A opus"]);
  });

  test.each([
    ["no reading check", undefined],
    ["no token", { ok: true, errors: [] }],
    ["wrong token", { ok: true, errors: [], token: "00000000" }],
  ])("with %s is recorded as unconfirmed", async (reason, readCheck) => {
    const run = await runDesign({ rules: [{ on: /^write A opus$/, reply: { readCheck } }] });
    expectEveryDesignCheck(run);
    expect(design(run, "A")?.readUnconfirmed).toEqual([{ label: "write A opus", reason }]);
  });

  test("with the token of its nonce and reading list is confirmed", async () => {
    const run = await runDesign();
    expectEveryDesignCheck(run);
    expect(run.calls.find((c) => c.label === "write A opus")?.reply?.readCheck?.token).toBeString();
    expect(design(run, "A")?.readUnconfirmed).toEqual([]);
  });

  test("of a reply that asks is not recorded", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^write A opus$/,
          reply: {
            asks: [
              {
                kind: "code reading",
                question: "Which function runs the scroll?",
                context: "the design of A",
              },
            ],
            reads: FAILED,
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(design(run, "A")?.readFailures).toEqual([]);
  });
});

test("a failed reading check of the decision agent is recorded for its design", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^write B /,
        reply: { openQuestions: [{ title: "Which module owns the reveal queue?" }] },
      },
      { on: /^decide B 1$/, reply: { ...DECIDED, reads: FAILED } },
    ],
  });
  expectEveryDesignCheck(run);
  expect(design(run, "B")?.readFailures?.map((f) => f.label)).toEqual(["decide B 1"]);
});

test("a feedback copy that failed is made again, and is no failure once it is made", async () => {
  let tries = 0;
  const run = await runDesign({
    rules: [
      {
        on: /^feedback A\b/,
        reply: () => (++tries < 3 ? { ok: false, note: "notRun" } : { ok: true, note: "" }),
      },
    ],
  });
  expectEveryDesignCheck(run);
  // the copy is made at each round too, so the third try is the least that happened
  expect(tries).toBeGreaterThanOrEqual(3);
  expect(run.out?.feedbackFailures?.some((f) => f.key === "A")).toBe(false);
});

test("a feedback copy that cannot be made is reported", async () => {
  const run = await runDesign({
    rules: [{ on: /^feedback A\b/, reply: { ok: false, note: "No space left on device" } }],
  });
  expectEveryDesignCheck(run);
  expect(run.out?.feedbackFailures?.some((f) => f.key === "A" && /No space/.test(f.reason))).toBe(
    true,
  );
});
