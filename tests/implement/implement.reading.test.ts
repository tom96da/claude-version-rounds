// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Read, Reply } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import { built, labels } from "./facts.ts";
import { removeTemps, runImplement } from "./support.ts";
import type { ImplementRun } from "./support.ts";

afterAll(removeTemps);

// the first file of the common project rules, 58 lines long
const read = (linesRead: number): Read[] => [
  { file: "rules/common.md", linesRead, totalLines: 58, quote: "a line" },
];
const SHORT = read(3);
const WHOLE = read(58);
const implReads = (reads: Read[], extra: Reply = {}) => built({ reads, ...extra });
/** The calls whose reading a runner checked, of the implementer of A-1. */
const checked = (run: ImplementRun) =>
  run.calls
    .filter((c) => c.label.startsWith("readcheck impl A-1") && c.reply)
    .map((c) => c.label.slice(10).replace(/ retry$/, ""))
    .join();

test("an agent that checks its own reading needs no runner", async () => {
  const run = await runImplement({ selfCheck: true });
  expectEveryImplementCheck(run);
  expect(labels(run).filter((l) => l.startsWith("readcheck "))).toEqual([]);
});

describe("the reading check of the implementer of A-1", () => {
  test("that gives no answer once is retried", async () => {
    const run = await runImplement({
      rules: [
        { on: /^readcheck impl A-1$/, reply: null },
        { on: /^impl A-1/, reply: implReads(WHOLE) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("readcheck impl A-1 retry");
    expect(run.out?.readUnchecked).toEqual([]);
  });

  test("that gives no answer twice leaves the reply unchecked", async () => {
    const run = await runImplement({
      rules: [
        { on: /^readcheck impl A-1( retry)?$/, reply: null },
        { on: /^impl A-1/, reply: implReads(WHOLE) },
      ],
    });
    expectEveryImplementCheck(run, { except: ["noReadUnchecked"] });
    expect(run.out?.readUnchecked).toEqual(["impl A-1"]);
    expect(labels(run)).not.toContain("impl A-1 reread");
  });
});

describe("a short read of the implementer of A-1", () => {
  test("is reread once", async () => {
    const run = await runImplement({
      rules: [
        { on: /^impl A-1$/, reply: implReads(SHORT) },
        { on: /^impl A-1/, reply: implReads(WHOLE) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(checked(run)).toBe("impl A-1,impl A-1 reread");
    expect(run.out?.readFailures).toEqual([]);
    expect(labels(run)).toContain("commit A-1");
  });

  test("that is short again is recorded and the unit goes on", async () => {
    const run = await runImplement({ rules: [{ on: /^impl A-1/, reply: implReads(SHORT) }] });
    expectEveryImplementCheck(run);
    expect(checked(run)).toBe("impl A-1,impl A-1 reread");
    expect(run.out?.readFailures.map((x) => x.label)).toEqual(["impl A-1"]);
    expect(run.out?.readFailures[0]?.reasons[0]).toMatch(/linesRead 3/);
    expect(labels(run)).toContain("commit A-1");
  });

  test("in a reply that asks is checked only after the advice", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1/,
          nth: 1,
          reply: implReads(SHORT, {
            adviceRequests: [{ kind: "failure", question: "TS2322 stays", context: "log" }],
          }),
        },
        { on: /^impl A-1/, reply: implReads(WHOLE) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(checked(run)).toBe("impl A-1");
    const all = labels(run);
    expect(all.indexOf("advise A-1 failure")).toBeGreaterThanOrEqual(0);
    expect(all.indexOf("advise A-1 failure")).toBeLessThan(all.indexOf("readcheck impl A-1"));
    expect(all.filter((x) => x === "impl A-1")).toHaveLength(2);
  });
});

test("a feedback copy that cannot be made is reported in feedbackFailures only", async () => {
  const run = await runImplement({
    rules: [{ on: /^feedback A-1$/, reply: { ok: false, note: "No space left on device" } }],
  });
  expectEveryImplementCheck(run);
  expect(run.out?.feedbackFailures?.some((f) => f.key === "A-1" && /No space/.test(f.reason))).toBe(
    true,
  );
  expect(run.out?.unresolved.some((u) => u.id === "(feedback)")).toBe(false);
});
