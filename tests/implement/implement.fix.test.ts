// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Reply, Rule } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import { built, callOf, labels, promptOf, reported, reviewed, unitJson } from "./facts.ts";
import { DECIDED, consultAnswer, removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

describe("a fixer that asks past maxAskRounds", () => {
  const rules = (choice?: string): Rule[] => [
    {
      on: /^review D-1 sonnet 1$/,
      reply: reviewed({
        id: "F1",
        content: "bug",
        evidence: "e",
        commit: "x",
        score: 7,
        scoreReason: "r",
      }),
    },
    {
      on: /^fix D-1/,
      reply: {
        resolutions: [],
        changesByCommit: [],
        outsideFiles: [],
        questions: [{ question: "fq", context: "c" }],
      },
    },
    ...(choice
      ? [
          {
            on: /^consult /,
            reply: (c: Parameters<typeof consultAnswer>[0]) => consultAnswer(c, { choice }),
          },
        ]
      : []),
  ];

  test("is stopped and its edits saved", async () => {
    const run = await runImplement({ args: { maxAskRounds: 4 }, rules: rules() });
    expectEveryImplementCheck(run);
    expect(labels(run).some((l) => l.startsWith("discard "))).toBe(true);
    expect(run.out?.unresolved.some((u) => /fixer stopped/.test(u.reason))).toBe(true);
    expect(run.out?.stoppedLanes).toEqual([]);
  });

  test("stops its lane when the decision agent says stop", async () => {
    const run = await runImplement({ args: { maxAskRounds: 4 }, rules: rules("stop") });
    expectEveryImplementCheck(run);
    expect(run.out?.stoppedLanes.some((x) => x.lane === "WD")).toBe(true);
    expect(run.out?.blockedUnits.map((b) => b.unit)).not.toContain("C-1");
  });

  test("keeps its edits when the decision agent continues", async () => {
    const run = await runImplement({ args: { maxAskRounds: 4 }, rules: rules("continue") });
    expectEveryImplementCheck(run);
    expect(labels(run).some((l) => l.startsWith("discard "))).toBe(false);
    expect(labels(run).some((l) => l.startsWith("settle "))).toBe(true);
    // the fold backs up the lane in a reference of the version, not in a branch
    const fold = run.calls.find((c) => c.label.startsWith("settle "))?.prompt ?? "";
    expect(fold).toContain(`refs/rounds/${run.args.version}/backup/`);
    expect(fold).not.toContain("backup branch");
    expect(run.out?.unresolved.some((u) => /fixer stopped \(/.test(u.reason))).toBe(false);
  });
});

describe("a fixer that asks the same question again", () => {
  test("goes to the decision agent after three replies, with no limit set", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^review D-1 sonnet 1$/,
          reply: reviewed({
            id: "F1",
            content: "bug",
            evidence: "e",
            commit: "x",
            score: 7,
            scoreReason: "r",
          }),
        },
        {
          on: /^fix D-1/,
          reply: {
            resolutions: [],
            changesByCommit: [],
            outsideFiles: [],
            questions: [{ question: "fq", context: "c" }],
          },
        },
        {
          on: /^consult /,
          reply: (c: Parameters<typeof consultAnswer>[0]) =>
            consultAnswer(c, { choice: "partial" }),
        },
      ],
    });
    expectEveryImplementCheck(run);
    const fixes = labels(run).filter((l) => l.startsWith("fix D-1"));
    expect(fixes).toContain("fix D-1 sonnet1 2");
    expect(fixes).not.toContain("fix D-1 sonnet1 3");
    expect(labels(run).some((l) => l.startsWith("consult "))).toBe(true);
  });
});

describe("the settling and the fixups of a fix pass", () => {
  const finding = reviewed({
    id: "F1",
    kind: "finding",
    content: "bug",
    evidence: "e",
    commit: "HEAD",
    score: 3,
    scoreReason: "r",
  });

  test("are made by a tool in one command with the formatters, and the committer is not asked", async () => {
    const run = await runImplement({
      rules: [{ on: /^review D-1 sonnet 1$/, nth: 1, reply: finding }],
    });
    expectEveryImplementCheck(run);
    const all = labels(run);
    // the formatters run in the command of the tool, before it, and the exit code goes to the tool
    expect(all.some((l) => l.startsWith("format "))).toBe(false);
    const settleCmd = promptOf(run, "settle D-1");
    expect(settleCmd).toMatch(
      /\( cd '[^']+' && .*\) > \/dev\/null 2>&1; export FORMAT_EXIT=\$\?; node /,
    );
    // the fixup carries the changes of the fixer by commit, and the backup reference
    const fixup = unitJson(callOf(run, "fixup D-1 sonnet1")) as {
      base: string;
      backup: string;
      changes: { commit: string; paths: string[] }[];
    };
    expect(fixup.changes).toEqual([{ commit: "x", paths: ["p"] }]);
    expect(fixup.backup).toContain(`refs/rounds/${run.args.version}/backup/`);
    expect(all.filter((l) => / by agent( retry)?$/.test(l))).toEqual([]);
  });

  test("go to the committer with the reason of the tool when the tool cannot do them", async () => {
    const run = await runImplement({
      rules: [
        { on: /^review D-1 sonnet 1$/, nth: 1, reply: finding },
        { on: /^fixup D-1 sonnet1$/, reply: { ok: false, errors: ["the fold conflicts"] } },
      ],
    });
    expect(promptOf(run, "fixup D-1 sonnet1 by agent")).toContain(
      "could not do it here: the fold conflicts",
    );
  });
});

describe("a fix that changes a commit message only", () => {
  test("goes to the tool that folds the fixes, with the new message of the commit", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^review D-1 sonnet 1$/,
          reply: reviewed({
            id: "F1",
            kind: "finding",
            content: "the body says too much",
            evidence: "e",
            commit: "x",
            score: 3,
            scoreReason: "r",
          }),
        },
        {
          on: /^fix D-1 sonnet1 0$/,
          reply: {
            resolutions: [{ id: "F1", resolution: "fixed", evidence: "new body" }],
            changesByCommit: [],
            messages: [{ commit: "x", message: "title\n\n- new body" }],
            outsideFiles: [],
            questions: [],
          },
        },
      ],
    });
    expectEveryImplementCheck(run);
    const fixup = unitJson(callOf(run, "fixup D-1 sonnet1")) as { messages: unknown };
    expect(fixup.messages).toContainEqual({ commit: "x", message: "title\n\n- new body" });
  });
});

describe("the progress group of the tools that commit", () => {
  test("is Commit, as it is for the committer that they stand in for", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^review D-1 sonnet 1$/,
          nth: 1,
          reply: reviewed({
            id: "F1",
            kind: "finding",
            content: "bug",
            evidence: "e",
            commit: "HEAD",
            score: 3,
            scoreReason: "r",
          }),
        },
      ],
    });
    expectEveryImplementCheck(run);
    for (const label of ["commit D-1", "fixup D-1 sonnet1", "settle D-1"])
      expect(`${label}: ${callOf(run, label)?.opts.phase}`).toBe(`${label}: Commit`);
  });
});

describe("the progress groups of the calls around the implementer", () => {
  test("leave Implement to the implementer", async () => {
    const run = await runImplement({ rules: [] });
    expectEveryImplementCheck(run);
    const groups = {
      "feedback D-1": "Prepare",
      "history D-1": "Prepare",
      "head D-1": "Prepare",
      "impl D-1": "Implement",
      "tip D-1": "Record",
      "record D-1": "Record",
      "clean D-1": "Record",
    };
    const seen = Object.fromEntries(
      Object.keys(groups).map((label) => [label, callOf(run, label)?.opts.phase]),
    );
    expect(seen).toEqual(groups);
    const inImplement = run.calls.filter((c) => c.opts.phase === "Implement").map((c) => c.label);
    expect(inImplement.filter((l) => !l.startsWith("impl "))).toEqual([]);
  });
});

describe("a suggestion of score 9", () => {
  const rules = (adopt: boolean): Rule[] => [
    {
      on: /^review D-1 sonnet 1$/,
      reply: reviewed({
        id: "S1",
        kind: "suggestion",
        effect: "faster create",
        content: "batch it",
        evidence: "bench",
        commit: "x",
        score: 9,
        scoreReason: "r",
      }),
    },
    {
      on: /^fix D-1/,
      reply: (c) => ({
        resolutions: [
          ...new Set([...c.prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1] ?? "")),
        ].map((id) => ({
          id,
          resolution: adopt ? "fixed" : "declined",
          productionChanged: adopt,
          evidence: "measured",
        })),
        changesByCommit: adopt ? [{ commit: "x", paths: ["p"] }] : [],
        outsideFiles: [],
        questions: [],
      }),
    },
  ];

  test("that is declined leaves nothing unresolved and starts no round", async () => {
    const run = await runImplement({ rules: rules(false) });
    expectEveryImplementCheck(run);
    expect(run.out?.unresolved).toEqual([]);
    expect(run.out?.rejectedWithEvidence).toEqual([]);
    expect(run.out?.suggestions.map((x) => x.state)).toEqual(["declined"]);
    expect(labels(run)).not.toContain("review D-1 sonnet 2");
  });

  test("that is adopted starts no round", async () => {
    const run = await runImplement({ rules: rules(true) });
    expectEveryImplementCheck(run);
    expect(run.out?.suggestions.map((x) => x.state)).toEqual(["adopted"]);
    expect(labels(run)).not.toContain("review D-1 sonnet 2");
  });
});

describe("a departure from the design", () => {
  const departs: Rule = {
    on: /^impl A-1$/,
    reply: built({
      designDeviations: [
        { what: "one native instead of two", section: "4", reason: "simpler", evidence: "test t1" },
      ],
    }),
  };
  const approval = (yes: boolean, decision: string): Reply => ({
    ...DECIDED,
    questionKind: "approval",
    approval: yes ? "yes" : "no",
    decision,
  });
  const accepted = (run: Awaited<ReturnType<typeof runImplement>>) =>
    run.out?.designDeviations.map((d) => d.accepted) ?? [];

  test("that the decision agent accepts reaches the reviewer as accepted", async () => {
    let noDeparture = false;
    const run = await runImplement({
      rules: [
        departs,
        { on: /^decide/, reply: approval(true, "kept: same behaviour") },
        {
          on: /^review A-1 sonnet 1$/,
          when: (c) => !c.prompt.includes('accepted (never ask to undo them): [{"unit":"A-1"'),
          reply: () => {
            noDeparture = true;
            return reviewed({
              id: "X",
              kind: "finding",
              content: "no deviation",
              evidence: "e",
              commit: "x",
              score: 1,
              scoreReason: "r",
            });
          },
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(accepted(run)).toEqual([true]);
    expect(noDeparture).toBe(false);
    expect(run.out?.judgments.some((j) => j.kind === "deviation")).toBe(true);
    expect(run.out?.reportAfterwards).toEqual([]);
  });

  test("that the decision agent rejects is reported once", async () => {
    const run = await runImplement({
      args: { maxAskRounds: 4 },
      rules: [departs, { on: /^decide/, reply: approval(false, "the specification needs two") }],
    });
    expectEveryImplementCheck(run);
    expect(accepted(run)).toEqual([false]);
    expect(labels(run).some((l) => l.startsWith("consult "))).toBe(true);
    expect(reported(run, "deviation")).toBe("approval no");
  });

  test("answered without yes or no is asked again for its form", async () => {
    const run = await runImplement({
      rules: [
        departs,
        { on: /^decide A-1 0$/, reply: { ...DECIDED, decision: "kept: same behaviour" } },
        { on: /^decide A-1 0 form$/, reply: approval(true, "kept: same behaviour") },
        { on: /^decide/, reply: approval(false, "d") },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("decide A-1 0 form");
    expect(accepted(run)).toEqual([true]);
  });

  test("answered twice without yes or no is not accepted", async () => {
    const run = await runImplement({
      args: { maxAskRounds: 4 },
      rules: [
        departs,
        { on: /^decide A-1 0( form)?$/, reply: { ...DECIDED, decision: "kept: same behaviour" } },
        { on: /^decide/, reply: approval(false, "d") },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("decide A-1 0 form");
    expect(accepted(run).length).toBeGreaterThan(0);
    expect(accepted(run)).not.toContain(true);
  });
});

test("a finding that stays open after its decision reaches the next review as escalated", async () => {
  const finding = { content: "bug", evidence: "e", commit: "x", score: 7, scoreReason: "r" };
  const resolved = (id: string, resolution: string, evidence: string) => ({
    id,
    resolution,
    productionChanged: resolution === "fixed",
    evidence,
  });
  const fixes = (resolutions: Reply["resolutions"]): Reply => ({
    resolutions,
    changesByCommit: [],
    outsideFiles: [],
    questions: [],
  });
  const run = await runImplement({
    rules: [
      {
        on: /^review D-1 sonnet 1$/,
        reply: reviewed({ id: "F1", ...finding }, { id: "F2", ...finding }),
      },
      {
        on: /^fix D-1 sonnet1 0$/,
        reply: fixes([
          resolved("D-1/sonnet1/F1", "fixed", "done"),
          resolved("D-1/sonnet1/F2", "escalated", "for the push session"),
        ]),
      },
      {
        on: /^fix D-1 sonnet1 escalated/,
        reply: fixes([resolved("D-1/sonnet1/F2", "escalated", "still for the push session")]),
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(promptOf(run, "review D-1 sonnet 2")).toMatch(
    /"id":"D-1\/sonnet1\/F2"[^}]*"resolution":"escalated","resolutionEvidence":"still for the push session"/,
  );
});

describe("a finding that the record has decided", () => {
  const review: Rule = {
    on: /^review D-1 sonnet 1$/,
    reply: reviewed({
      id: "F1",
      content: "bug",
      evidence: "e",
      commit: "x",
      score: 7,
      scoreReason: "r",
    }),
  };
  const fix: Rule = {
    on: /^fix D-1 sonnet1 0$/,
    reply: {
      resolutions: [
        {
          id: "D-1/sonnet1/F1",
          resolution: "decided",
          record: "D7",
          productionChanged: false,
          evidence: "D7 leaves it for the push session",
        },
      ],
      changesByCommit: [],
      outsideFiles: [],
      questions: [],
    },
  };
  const shown = (superseded?: string): Rule => ({
    on: /^decision D7$/,
    reply: {
      ok: true,
      errors: [],
      id: "D7",
      kind: "decision",
      text: "t",
      ...(superseded ? { superseded } : {}),
    },
  });
  const left = (run: Awaited<ReturnType<typeof runImplement>>) =>
    run.out?.unresolved.map((u) => u.reason) ?? [];

  test("is left open without the decision agent", async () => {
    const run = await runImplement({ rules: [review, fix, shown()] });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l.startsWith("decide"))).toEqual([]);
    expect(left(run)).toEqual(["left as decided in D7: D7 leaves it for the push session"]);
    expect(promptOf(run, "decision D7")).toMatch(/search-record\.mjs \S+ --record \S+ --show D7/);
  });

  test("goes to the decision agent when the record does not hold the decision", async () => {
    const run = await runImplement({ rules: [review, fix, shown("D9")] });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l.startsWith("decide"))).toEqual(["decide D-1 0"]);
  });

  test("is looked up by the reviewer and the fixer too", async () => {
    const run = await runImplement({ rules: [review, fix, shown()] });
    const cmd = /node \S+\/search-record\.mjs \S+ --record \S+ </;
    expect(promptOf(run, "review D-1 sonnet 1")).toMatch(cmd);
    expect(promptOf(run, "fix D-1 sonnet1 0")).toMatch(cmd);
  });
});
