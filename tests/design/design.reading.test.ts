// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import type { Read } from "../support/runtime.ts";
import { expectEveryDesignCheck } from "./checks.ts";
import { DECIDED, runDesign } from "./support.ts";

const SHORT: Read[] = [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }];
const reads = (run: Awaited<ReturnType<typeof runDesign>>, letter: string) =>
  run.out?.designs?.find((d) => d.letter === letter);

describe("the reading check of the writer of A", () => {
  test("that gives no answer once is retried", async () => {
    const run = await runDesign({ rules: [{ on: /^readcheck write A \S+$/, reply: null }] });
    expectEveryDesignCheck(run);
    expect(reads(run, "A")?.readUnchecked).toEqual([]);
  });

  test("that gives no answer twice leaves the reply unchecked", async () => {
    const run = await runDesign({
      rules: [{ on: /^readcheck write A \S+( retry)?$/, reply: null }],
    });
    expectEveryDesignCheck(run);
    expect(reads(run, "A")?.readUnchecked).toEqual(["write A opus"]);
  });
});

describe("the reads of the writer of A", () => {
  test("that are whole need no reread", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^write A opus$/,
          reply: {
            reads: [
              { file: "RULES.md", linesRead: 40, totalLines: 40, quote: "a line near the end" },
            ],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "write A opus reread")).toBe(false);
  });

  test("that are short are reread once", async () => {
    const run = await runDesign({ rules: [{ on: /^write A opus$/, reply: { reads: SHORT } }] });
    expectEveryDesignCheck(run);
    expect(run.calls.filter((c) => c.label === "write A opus reread")).toHaveLength(1);
  });

  test("that fail twice are recorded", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^write A opus( reread)?$/,
          reply: {
            reads: [{ file: "RULES.md", linesRead: 40, totalLines: 40, quote: "FIRSTLINE" }],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(reads(run, "A")?.readFailures?.map((f) => f.label)).toEqual(["write A opus"]);
  });

  test("checked by the agent itself need no runner", async () => {
    const run = await runDesign({
      selfCheck: true,
      rules: [{ on: /^write A opus$/, reply: { reads: SHORT } }],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.filter((c) => c.label.startsWith("readcheck "))).toEqual([]);
    expect(run.calls.some((c) => c.label === "write A opus reread")).toBe(true);
  });

  test("in a reply that asks are checked after the ask is served", async () => {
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
            reads: SHORT,
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "readcheck write A opus")).toBe(false);
  });
});

test("short reads of the decision agent are reread", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^write B /,
        reply: { openQuestions: [{ title: "Which module owns the reveal queue?" }] },
      },
      { on: /^decide B 1$/, reply: { ...DECIDED, reads: SHORT } },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "decide B 1 reread")).toBe(true);
});

test("a feedback copy that cannot be made is reported", async () => {
  const run = await runDesign({
    rules: [{ on: /^feedback A$/, reply: { ok: false, note: "No space left on device" } }],
  });
  expectEveryDesignCheck(run);
  expect(run.out?.feedbackFailures?.some((f) => f.key === "A" && /No space/.test(f.reason))).toBe(
    true,
  );
});
