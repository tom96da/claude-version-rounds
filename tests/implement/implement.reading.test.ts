// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Read, Reply } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import { built, labels } from "./facts.ts";
import { removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

// the first file of the common project rules
const read = (quote: string): Read[] => [{ file: "rules/common.md", quote }];
const implReads = (reads: Read[], extra: Reply = {}) => built({ reads, ...extra });

describe("the reading check of the implementer of A-1", () => {
  test("that failed is recorded and the unit goes on", async () => {
    const run = await runImplement({
      rules: [{ on: /^impl A-1/, reply: implReads(read("FIRSTLINE")) }],
    });
    expectEveryImplementCheck(run);
    expect(run.out?.readFailures).toEqual([
      { label: "impl A-1", reasons: ["rules/common.md: the quote is on line 1"] },
    ]);
    expect(labels(run)).toContain("commit A-1");
  });

  test.each([
    ["no reading check", undefined],
    ["no token", { ok: true, errors: [] }],
    ["wrong token", { ok: true, errors: [], token: "00000000" }],
  ])("with %s is recorded as unconfirmed", async (reason, readCheck) => {
    const run = await runImplement({
      rules: [{ on: /^impl A-1/, reply: { ...implReads(read("a line")), readCheck } }],
    });
    expectEveryImplementCheck(run, { except: ["noReadUnconfirmed"] });
    expect(run.out?.readUnconfirmed).toEqual([{ label: "impl A-1", reason }]);
  });

  test("with the token of its nonce and reading list is confirmed", async () => {
    const run = await runImplement({
      rules: [{ on: /^impl A-1/, reply: implReads(read("a line")) }],
    });
    expectEveryImplementCheck(run);
    expect(run.calls.find((c) => c.label === "impl A-1")?.reply?.readCheck?.token).toBeString();
    expect(run.out?.readUnconfirmed).toEqual([]);
  });

  test("of a reply that asks is recorded only from the reply after the advice", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1/,
          nth: 1,
          reply: implReads(read("FIRSTLINE"), {
            adviceRequests: [{ kind: "failure", question: "TS2322 stays", context: "log" }],
          }),
        },
        { on: /^impl A-1/, reply: implReads(read("a line")) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("advise A-1 failure");
    expect(run.out?.readFailures).toEqual([]);
  });
});

test("a feedback copy that cannot be made is reported in feedbackFailures only", async () => {
  const run = await runImplement({
    rules: [{ on: /^feedback A-1\b/, reply: { ok: false, note: "No space left on device" } }],
  });
  expectEveryImplementCheck(run);
  expect(run.out?.feedbackFailures?.some((f) => f.key === "A-1" && /No space/.test(f.reason))).toBe(
    true,
  );
  expect(run.out?.unresolved.some((u) => u.id === "(feedback)")).toBe(false);
});
