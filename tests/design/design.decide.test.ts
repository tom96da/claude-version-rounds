// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import type { Reply, Rule } from "../support/runtime.ts";
import { expectEveryDesignCheck, expectRunnerAppends } from "./checks.ts";
import { DECIDED, heavy, runDesign } from "./support.ts";

/** The writer of a design asks one open question. */
const asks = (on: RegExp, title: string): Rule => ({ on, reply: { openQuestions: [{ title }] } });
const decision = (run: Awaited<ReturnType<typeof runDesign>>, design: string) =>
  run.out?.decisions?.find((d) => d.design === design);

test("two open questions of one reply are decided at once", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^write A /,
        reply: {
          openQuestions: [
            { title: "Which event comes first, focus or click?", recommendation: "focus" },
            { title: "Does the module wait for a frame?" },
          ],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  const [a, b] = run.calls.filter((c) => /^decide A [12]$/.test(c.label));
  expect([a?.label, b?.label]).toEqual(["decide A 1", "decide A 2"]);
  expect(b?.start ?? Infinity).toBeLessThan(a?.end ?? 0);
});

test("a decision agent and a writer are told to search the record, not to read all of it", async () => {
  const run = await runDesign({
    rules: [{ on: /^write A /, reply: { openQuestions: [{ title: "Which event comes first?" }] } }],
  });
  expectEveryDesignCheck(run);
  const decide = run.calls.find((c) => c.label.startsWith("decide A "))?.prompt ?? "";
  const write = run.calls.find((c) => c.label.startsWith("write A "))?.prompt ?? "";
  for (const p of [decide, write]) {
    expect(p).toMatch(/node \S+\/search-record\.mjs \S+ --record \S+ </);
    expect(p).toContain("Before you ask or decide, search the record");
  }
  expect(decide).not.toMatch(/Read the design and \S+DECISIONS\.md whole/);
});

test("a Fable decision that changes an appended Opus one supersedes its entry", async () => {
  const run = await runDesign({
    rules: [
      asks(/^write B /, "Which module owns the reveal queue?"),
      {
        on: /^decide B 1$/,
        reply: {
          ...DECIDED,
          decision: "the document module",
          provisional: true,
          appendsProvisional: true,
        },
      },
      {
        on: /^decide B 1 fable$/,
        reply: { ...DECIDED, decision: "the window module", changedDecision: true },
      },
    ],
  });
  expectEveryDesignCheck(run);
  const entry = (label: string) => run.calls.find((c) => c.label === label)?.reply?.ledger?.entry;
  const first = entry("decide B 1");
  const again = entry("decide B 1 fable");
  expect(first).toBeString();
  expect(again).toBeString();
  expect(again).not.toBe(first);
  expect([...run.superseded]).toEqual([String(first)]);
  const d = decision(run, "B");
  expect({ decision: d?.decision, ledger: d?.ledger?.endsWith(` ${again}`) }).toEqual({
    decision: "the window module",
    ledger: true,
  });
});

describe("the runner appends", () => {
  test("a provisional decision that Fable keeps provisional", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write A /, "Does the module wait for a frame?"),
        { on: /^decide A 1( fable)?$/, reply: { ...DECIDED, provisional: true } },
      ],
    });
    expectEveryDesignCheck(run);
    expectRunnerAppends(run);
  });

  test("the default of a decision agent without an answer", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write A /, "Does the module wait for a frame?"),
        { on: /^decide A 1/, reply: null },
      ],
    });
    expectEveryDesignCheck(run);
    expectRunnerAppends(run);
  });
});

test("a question asked again by another design gets the earlier decision", async () => {
  const run = await runDesign({
    rules: [
      asks(/^write A /, "Is the scroll origin the content box?"),
      asks(/^write B /, "Is the scroll  origin the content box?"),
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.filter((c) => /^decide [AB] \d+$/.test(c.label))).toHaveLength(1);
});

describe("an impossible answer", () => {
  const question = "Can a test activate the window without a platform event?";
  const impossible = (quote: string): Reply => ({
    ...DECIDED,
    outcome: "impossible",
    decision: "remove window activation from A; C drops its activation viewpoints",
    basis: "the test platform has no activation route",
    citations: [{ file: "lib/test/window.src", line: 40, quote }],
    designs: ["A", "C"],
  });

  test("with a verified basis is listed", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write A /, question),
        { on: /^decide A 1$/, reply: impossible("fn activate") },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.out?.impossible?.map((e) => e.feature)).toEqual([question]);
  });

  test("with a basis that does not hold keeps the feature", async () => {
    const run = await runDesign({
      rules: [asks(/^write A /, question), { on: /^decide A 1$/, reply: impossible("WEAK quote") }],
    });
    expectEveryDesignCheck(run);
    expect(run.out?.impossible).toEqual([]);
  });
});

test("a fix left at the cap is decided as an afterCap question", async () => {
  const run = await runDesign({
    rules: [
      { on: /^review A /, reply: { production: [heavy(7)] } },
      {
        on: /^whole review fable$/,
        reply: { production: [heavy(7, "whole on A", { design: "A" })] },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.prompt.includes("Question from design A (afterCap)"))).toBe(true);
});

describe("a decision goes to reportAfterwards", () => {
  test("with an important kind", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write B /, "Should the Harness expose press as a public method?"),
        {
          on: /^decide B 1$/,
          reply: {
            ...DECIDED,
            importantKind: "public API",
            decision: "keep the method private as the design says",
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.out?.reportAfterwards?.map((x) => x.reportAfterwards)).toEqual([["important kind"]]);
  });

  test("with an approval answered no", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write B /, "Do we split the unit that moves the focus plan?"),
        {
          on: /^decide B 1$/,
          reply: {
            ...DECIDED,
            questionKind: "approval",
            approval: "no",
            decision: "do not split it",
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.out?.reportAfterwards?.map((x) => x.reportAfterwards)).toEqual([["approval no"]]);
  });
});

test("a method answer with fewer than two options is asked again for its form", async () => {
  const run = await runDesign({
    rules: [
      asks(/^write B /, "Which module owns the reveal queue?"),
      {
        on: /^decide B 1$/,
        reply: { ...DECIDED, questionKind: "method", options: [], decision: "the document module" },
      },
      {
        on: /^decide B 1 form$/,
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
  expectEveryDesignCheck(run);
  expect(run.calls.filter((c) => c.label === "decide B 1 form")).toHaveLength(1);
});

test("an Opus decision that cites nothing is decided again by Fable", async () => {
  const run = await runDesign({
    rules: [
      asks(/^write C /, "Does a modifier-only key fire keypress?"),
      { on: /^decide C 1$/, reply: { ...DECIDED, citations: [], basis: "memory" } },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.find((c) => c.label === "decide C 1 fable")?.model).toBe("fable");
});

describe("a decision that asks", () => {
  test("for advice gets an adviser call and a new round", async () => {
    const run = await runDesign({
      rules: [
        asks(/^write A opus$/, "Does the platform deliver focus before click?"),
        {
          on: /^decide A 1$/,
          reply: {
            ...DECIDED,
            outcome: "advice",
            adviceRequest: "What does the test platform do on activate?",
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => /^decide A 1 round\d$/.test(c.label))).toBe(true);
  });

  const measure: Rule[] = [
    asks(/^write A opus$/, "Does the reference fire focus before click?"),
    {
      on: /^decide A 1$/,
      reply: {
        ...DECIDED,
        outcome: "measure",
        measureRequests: [
          { id: "Q1", what: "focus and click order on a button", decides: "the order" },
        ],
      },
    },
  ];

  test("for a measurement gets a measure call and a new round", async () => {
    const run = await runDesign({ rules: measure });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "measure A decide1")).toBe(true);
  });

  test("for a measurement under skipMeasure is decided provisionally with its requests", async () => {
    const run = await runDesign({ rules: measure, args: { skipMeasure: true } });
    expectEveryDesignCheck(run);
    expect(decision(run, "A")?.provisional).toBe(true);
    expect(decision(run, "A")?.measureRequests).toHaveLength(1);
  });
});
