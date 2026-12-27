// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Reply, Rule } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import { asking, built, C3DEPS, dead, labels, promptOf, reported, way } from "./facts.ts";
import { DECIDED, removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

/** The implementer of A-1 asks the same question twice before it builds. */
const sameQuestion: Rule = { on: /^impl A-1$/, nth: [1, 2], reply: asking("Same  question?") };
const decides = (reply: Rule["reply"]): Rule => ({ on: /^decide/, reply });
const decideCalls = (run: Awaited<ReturnType<typeof runImplement>>) =>
  labels(run).filter((l) => l.startsWith("decide"));

test("the decision agent searches the record and the implementer is told to", async () => {
  const run = await runImplement({
    rules: [{ on: /^impl A-1$/, nth: 1, reply: asking("Which name?", "a1.rs") }],
  });
  expectEveryImplementCheck(run);
  const cmd = /node \S+\/search-record\.mjs \S+ --record \S+ </;
  expect(promptOf(run, "decide A-1 0")).toMatch(cmd);
  expect(promptOf(run, "impl A-1")).toMatch(cmd);
  // a decision that follows one of the record is appended as a short entry that names it
  expect(promptOf(run, "decide A-1 0")).toContain('"sameAs": ""');
  // the decision agent does not read all of the record any more
  const told = /Read these files whole first, in this order: (.*?)\. The decision record is/.exec(
    promptOf(run, "decide A-1 0") ?? "",
  )?.[1];
  expect(told).not.toContain("DECISIONS.md");
});

test("an advice request asked twice goes to Opus, then to Fable", async () => {
  let n = 0;
  const run = await runImplement({
    rules: [
      {
        on: /^impl A-1$/,
        nth: [1, 2],
        reply: () =>
          built({
            changedPaths: [],
            adviceRequests: [{ kind: "failure", question: "TS2322 stays", context: "log" }],
            suppressions: ++n === 2 ? [{ place: "a.mts:3", reason: "r" }] : [],
          }),
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(
    run.calls.filter((c) => c.label.startsWith("advise ")).map((c) => `${c.model}:${c.label}`),
  ).toEqual(["opus:advise A-1 failure", "fable:advise A-1 failure"]);
  expect(run.out?.advice.count).toBe(2);
  expect(run.out?.advice.records).toHaveLength(2);
  expect(run.out?.suppressions).toHaveLength(1);
  expect(labels(run).filter((l) => l.startsWith("advicelog "))).toEqual([
    "advicelog A-1 1",
    "advicelog A-1 2",
  ]);
});

test("a question asked again is answered without a new decision agent", async () => {
  const run = await runImplement({ rules: [sameQuestion] });
  expectEveryImplementCheck(run);
  expect(decideCalls(run)).toHaveLength(1);
});

test("a decision whose basis fails its check is reported as provisional and unverified", async () => {
  const run = await runImplement({ unverified: true, rules: [sameQuestion] });
  expectEveryImplementCheck(run, { unverified: true });
  expect(reported(run, "question")).toBe("provisional:unverified");
});

test("a decision of an important kind is reported with its proposed standard", async () => {
  const run = await runImplement({
    rules: [
      sameQuestion,
      decides({ ...DECIDED, importantKind: "public API", proposedStandard: "a 1 ms floor" }),
    ],
  });
  expectEveryImplementCheck(run);
  expect(reported(run, "question")).toBe("important kind");
  expect(run.out?.proposedStandards).toHaveLength(1);
  expect(run.ledgerInputs.some((x) => x.input.entry.importantKind === "public API")).toBe(true);
  expect(
    run.out?.judgments.some((j) => j.kind === "question" && j.quotes[0] === 'std/dom.txt:1 "q"'),
  ).toBe(true);
  // the decision agent appended it, so no runner did
  expect(labels(run)).not.toContain("ledger A-1");
  expect(run.ledgerInputs.some((x) => x.label.startsWith("decide A-1 "))).toBe(true);
});

test("a decision that cites nothing is decided again by Fable", async () => {
  const run = await runImplement({
    rules: [
      sameQuestion,
      decides((c) => ({
        ...DECIDED,
        citations: c.label.endsWith("fable") ? DECIDED.citations : [],
      })),
    ],
  });
  expectEveryImplementCheck(run);
  expect(decideCalls(run)).toHaveLength(2);
});

test("a provisional decision is decided again by Fable", async () => {
  const run = await runImplement({
    rules: [
      sameQuestion,
      decides((c) => ({ ...DECIDED, provisional: !c.label.endsWith("fable") })),
    ],
  });
  expectEveryImplementCheck(run);
  expect(
    run.calls.some((c) => c.label.endsWith("fable") && c.prompt.includes("provisionally")),
  ).toBe(true);
});

test("the last round of a decision that asks for measurements must decide", async () => {
  const run = await runImplement({
    rules: [
      sameQuestion,
      decides((c) => ({
        ...DECIDED,
        outcome: c.opts.schema?.properties?.["outcome"]?.enum?.includes("measure")
          ? "measure"
          : "decided",
        citations: [{ file: "f", line: 1, quote: "q" }],
        measureRequests: [{ id: "I1", what: "w", decides: "d" }],
      })),
    ],
  });
  expectEveryImplementCheck(run);
  expect(
    run.calls.find((c) => c.label === "decide A-1 2")?.opts.schema?.properties?.["outcome"]?.enum,
  ).toEqual(["decided", "impossible"]);
  expect(run.out?.judgments.length).toBeGreaterThanOrEqual(1);
});

test("a method answer with fewer than two options is asked again for its form", async () => {
  const run = await runImplement({
    rules: [
      { on: /^impl A-1$/, nth: 1, reply: asking("Which module owns the reveal queue?") },
      {
        on: /^decide A-1 0$/,
        reply: { ...DECIDED, questionKind: "method", options: [], decision: "the document module" },
      },
      {
        on: /^decide A-1 0 form$/,
        reply: {
          ...DECIDED,
          questionKind: "method",
          options: [
            { option: "the document module", why: "chosen: it owns the focus model" },
            { option: "the window module", why: "rejected: it adapts the document" },
          ],
          decision: "the document module",
        },
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(labels(run)).toContain("decide A-1 0 form");
  expect(run.ledgerInputs.some((x) => x.input.entry.options.length === 2)).toBe(true);
});

describe("an impossible answer", () => {
  const rules = (quote: string): Rule[] => [
    {
      on: /^impl A-1$/,
      nth: 1,
      reply: asking("Can a test activate the window without a platform event?"),
    },
    {
      on: /^decide A-1 0$/,
      reply: {
        ...DECIDED,
        outcome: "impossible",
        decision: "drop window activation",
        units: ["B-1"],
        citations: [{ file: "lib/test/window.src", line: 40, quote }],
      },
    },
  ];

  test("with a verified basis is listed with its units", async () => {
    const run = await runImplement({ rules: rules("fn activate") });
    expectEveryImplementCheck(run, { except: ["noImpossibleWithoutAClaim"] });
    expect(run.out?.impossible.map((x) => x.units.join())).toEqual(["B-1"]);
    expect(run.ledgerInputs.some((x) => x.input.entry.impossible)).toBe(true);
  });

  test("with a basis that does not hold keeps the feature provisionally", async () => {
    const run = await runImplement({ rules: rules("WEAK quote") });
    expectEveryImplementCheck(run);
    expect(run.out?.impossible).toEqual([]);
    expect(
      run.out?.reportAfterwards.some(
        (x) =>
          x.kind === "question" &&
          !!x.decision?.startsWith("Keep the feature") &&
          x.reportAfterwards.includes("provisional"),
      ),
    ).toBe(true);
  });
});

test("a decision that changes a design is reported", async () => {
  const run = await runImplement({
    rules: [
      sameQuestion,
      decides({ ...DECIDED, designChange: "A: the specification drops the second native" }),
    ],
  });
  expectEveryImplementCheck(run);
  expect(reported(run, "question")).toBe("design change");
  expect(run.ledgerInputs.some((x) => x.input.entry.designChange)).toBe(true);
});

test("the last round of a decision keeps the advice given before a measurement", async () => {
  const both: Reply = {
    adviceRequest: "which path",
    measureRequests: [{ id: "I1", what: "w", decides: "d" }],
  };
  const run = await runImplement({
    rules: [
      sameQuestion,
      { on: /^decide A-1 0$/, reply: { ...DECIDED, ...both, outcome: "advice" } },
      { on: /^decide A-1 1$/, reply: { ...DECIDED, ...both, outcome: "measure" } },
    ],
  });
  expectEveryImplementCheck(run);
  expect(promptOf(run, "decide A-1 2")).toMatch(/Advice of the adviser[\s\S]*Measurement results/);
});

test("a consultation without an answer defers the dependents by the script", async () => {
  const run = await runImplement({ rules: [...dead("impl C-3"), ...dead("consult C-3")] });
  expectEveryImplementCheck(run);
  expect(labels(run)).not.toContain("consult C-3 again");
  expect(C3DEPS.map((u) => way(run, u))).toEqual(C3DEPS.map(() => "defer:script"));
  expect(run.out?.reportAfterwards.filter((x) => x.kind === "consultation")).toHaveLength(1);
});

test("an answer that follows a decision of the record is not sent to Fable", async () => {
  const run = await runImplement({
    rules: [
      { on: /^impl A-1$/, nth: 1, reply: asking("Which name?", "a1.rs") },
      decides({
        ...DECIDED,
        citations: [],
        ledger: {
          ok: true,
          entry: "D9",
          items: [{ ok: true, item: "sameAs D4", reason: "" }],
          errors: [],
        },
      }),
    ],
  });
  expect(decideCalls(run)).toEqual(["decide A-1 0"]);
});
