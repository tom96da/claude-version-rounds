// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Reply, Rule } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import {
  built,
  callOf,
  dead,
  expectRecoveredAfterTwoFailures,
  labels,
  nth,
  promptOf,
  reviewed,
  unitJson,
} from "./facts.ts";
import { REPO, consultAnswer, removeTemps, runImplement } from "./support.ts";
import { forkTable } from "./tables.ts";

afterAll(removeTemps);

const STEPS = JSON.parse(await Bun.file(`${REPO}/project.json`).text()).checkSteps as string[];
/** The checks of D-1 fail at step 6, a test. */
const red: Rule = {
  on: /^checks D-1-c/,
  reply: {
    summary: `${STEPS.map((s) => `step ${s} exit=${s === "6" ? 1 : 0} warnings=0 : c`).join("\n")}\nDONE`,
  },
};
const recovered = (consult: string): Reply => ({
  ok: true,
  actions: [
    {
      what: "checked the worktree and the head",
      why: "the event",
      check: "clean, at the recorded sha",
    },
  ],
  consult,
  note: "",
});
const cannot = (note: string): Reply => ({ ok: false, actions: [], consult: "", note });

describe("an agent that gives no answer twice brings the recovery role", () => {
  test("which asks for a plan change of the decision agent", async () => {
    const run = await runImplement({
      rules: [
        ...dead("review D-1 sonnet 1"),
        { on: /^recover /, reply: recovered("defer D-2 behind D-3") },
      ],
    });
    expectEveryImplementCheck(run);
    expectRecoveredAfterTwoFailures(run, /^review D-1 sonnet 1( retry)?$/);
    expect(
      run.out?.consultations.some(
        (c) =>
          c.unit === "D-1" &&
          /asks for a plan change after the event "two failures of one agent": defer D-2 behind D-3/.test(
            c.what,
          ),
      ),
    ).toBe(true);
    expect(run.out?.stoppedLanes).toEqual([]);
    const choices = run.calls.find((c) => c.label === "consult D-1")?.opts.schema?.properties?.[
      "choice"
    ]?.enum;
    expect(choices).toEqual(expect.arrayContaining(["defer", "move", "split", "rewind"]));
  });

  test("which stops the lane when the work cannot go on", async () => {
    const run = await runImplement({
      rules: [
        ...dead("review D-1 sonnet 1"),
        { on: /^recover D-1 /, reply: cannot("the lane cannot go on") },
      ],
    });
    expectEveryImplementCheck(run);
    expectRecoveredAfterTwoFailures(run, /^review D-1 sonnet 1( retry)?$/);
    expect(run.out?.stoppedLanes.some((x) => x.lane === "WD" && x.unit === "D-1")).toBe(true);
    expect(labels(run)).not.toContain("impl D-2");
    expect(labels(run)).toContain("impl C-1");
  });

  const cases: Array<[string, string, Rule[]]> = [
    ["the committer of a settle", "settle D-1", []],
    [
      "the committer of a fixup",
      "fixup D-1 sonnet1",
      [
        {
          on: /^review D-1 sonnet 1$/,
          reply: reviewed({
            id: "F1",
            kind: "finding",
            content: "bug",
            evidence: "e",
            commit: "x",
            score: 3,
            scoreReason: "r",
          }),
        },
      ],
    ],
    [
      "the committer of the specs",
      "specs D-1",
      [
        {
          on: /^impl D-1$/,
          reply: built({ neededSpecs: [{ path: "std/x", url: "u", reason: "r" }] }),
        },
      ],
    ],
    ["the recovery role that leaves a test out", "leaveout D-1 tests", [red]],
    ["the diagnoser of red checks", "diagnose D-1-c1", [red]],
    [
      "the auditor of a no-change claim",
      "audit A-1 0",
      [
        {
          on: /^impl A-1$/,
          nth: 1,
          reply: built({ changedPaths: [], noChange: true, noChangeReason: "r" }),
        },
      ],
    ],
  ];
  for (const [who, label, rules] of cases)
    test(`after ${who}`, async () => {
      const run = await runImplement({ rules: [...dead(label), ...rules] });
      expectEveryImplementCheck(run);
      expectRecoveredAfterTwoFailures(run, new RegExp(`^${label}( retry)?$`));
    });

  test("which goes back to an earlier unit with a rewind", async () => {
    let rewound = false;
    const run = await runImplement({
      rules: [
        { on: /^review E-3 sonnet 1( retry)?$/, when: () => !rewound, reply: null },
        {
          on: /^recover E-3 rewind$/,
          reply: () => {
            rewound = true;
            return recovered("");
          },
        },
        { on: /^recover E-3 two-failures-of-one-agent$/, reply: recovered("go back to E-2") },
        {
          on: /^consult E-3$/,
          reply: (c) => consultAnswer(c, { choice: "rewind", target: "E-2" }),
        },
      ],
    });
    expectEveryImplementCheck(run);
    expectRecoveredAfterTwoFailures(run, /^review E-3 sonnet 1( retry)?$/);
    expect(labels(run)).toContain("recover E-3 rewind");
    expect(nth(run, "impl E-2", 1)).toBeGreaterThan(labels(run).indexOf("recover E-3 rewind"));
    expect(run.calls[nth(run, "impl E-2", 1)]?.prompt).toContain("done again after a rewind");
    expect(run.out?.stoppedLanes).toEqual([]);
    // the saved head is a reference of the version, not a branch
    expect(promptOf(run, "recover E-3 rewind")).toContain(
      `refs/rounds/${run.args.version}/rewind/E-2`,
    );
    expect(promptOf(run, "recover E-3 rewind")).not.toContain("backup-rewind");
  });
});

describe("an error of the script inside a unit", () => {
  const throws: Rule = {
    on: /^tip C-4$/,
    reply: () => {
      throw new Error("a script error");
    },
  };

  test("is repaired by the recovery role and the lane goes on", async () => {
    const run = await runImplement({ rules: [throws] });
    expectEveryImplementCheck(run);
    const all = labels(run);
    expect(all.indexOf("recover C-4 stopped-lane")).toBeGreaterThanOrEqual(0);
    expect(all.indexOf("impl A-1")).toBeGreaterThan(all.indexOf("recover C-4 stopped-lane"));
    expect(run.out?.stoppedLanes).toEqual([]);
    expect(
      run.out?.failures.some((f) => f.stage === "C-4" && /recovery agent repaired it/.test(f.what)),
    ).toBe(true);
  });

  test("stops the lane when the recovery role cannot repair it", async () => {
    const run = await runImplement({
      rules: [
        throws,
        { on: /^recover C-4 stopped-lane$/, reply: cannot("the worktree is broken") },
      ],
    });
    expectEveryImplementCheck(run);
    expect(run.out?.stoppedLanes.some((x) => x.lane === "WC" && x.unit === "C-4")).toBe(true);
    expect(labels(run)).not.toContain("impl A-1");
    expect(run.out?.blockedUnits.map((b) => b.unit)).toContain("A-1");
  });
});

test("a repair that names a fork which its lane has not joined is refused", async () => {
  const run = await runImplement({
    table: forkTable(),
    args: { done: { "F-2": { lane: "W", sha: "sha-F-2", subject: "msg F-2", extra: "" } } },
    rules: [
      {
        on: /^impl F-4$/,
        nth: [1],
        reply: built({ changedPaths: [], blocked: "the fork is not on the lane" }),
      },
      {
        on: /^consult F-4/,
        reply: (c) => consultAnswer(c, { choice: "repair", repair: "pick x", contains: ["F-2"] }),
      },
    ],
  });
  expect(promptOf(run, "consult F-4 again")).toMatch(/not joined into the lane: F-2/);
  expect(labels(run)).not.toContain("recover F-4 repair");
});

describe("a repair that the decision agent chooses", () => {
  const blockedImpl = (times: number[]): Rule => ({
    on: /^impl A-1$/,
    nth: times,
    reply: built({ changedPaths: [], blocked: "the lane has the wrong base" }),
  });
  const repair: Rule = {
    on: /^consult A-1/,
    reply: (c) =>
      consultAnswer(c, {
        choice: "repair",
        repair: "put the lane on the commit of the base",
        contains: [],
      }),
  };

  test("starts the recovery role with the repair and the unit again after it holds", async () => {
    const run = await runImplement({ rules: [blockedImpl([1]), repair] });
    expectEveryImplementCheck(run);
    const all = labels(run);
    expect(all.indexOf("recover A-1 repair")).toBeGreaterThan(all.indexOf("consult A-1"));
    expect(all.indexOf("verify A-1")).toBeGreaterThan(all.indexOf("recover A-1 repair"));
    expect(promptOf(run, "recover A-1 repair")).toContain("put the lane on the commit of the base");
    expect(promptOf(run, "recover A-1 repair")).toContain("The next step accepts");
    expect(all.filter((l) => l === "impl A-1")).toHaveLength(2);
    expect(all).toContain("record A-1");
    expect(run.out?.stoppedLanes).toEqual([]);
  });

  test("stops the lane with what the recovery role said when it does not hold", async () => {
    const run = await runImplement({
      rules: [
        blockedImpl([1]),
        repair,
        { on: /^recover A-1 repair$/, reply: cannot("the base is gone") },
        { on: /^verify /, reply: { ok: false, errors: ["the line is not repaired"] } },
      ],
    });
    expectEveryImplementCheck(run);
    const why = run.out?.failedUnits.find((f) => f.unit === "A-1")?.reason ?? "";
    expect(why).toContain("the line is not repaired");
    expect(why).toContain("the base is gone");
    expect(run.out?.stoppedLanes.map((l) => l.unit)).toContain("A-1");
  });

  test("is refused the third time for one unit", async () => {
    const run = await runImplement({ rules: [blockedImpl([1, 2, 3]), repair] });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l === "recover A-1 repair")).toHaveLength(2);
    expect(run.out?.failedUnits.find((f) => f.unit === "A-1")?.reason).toContain("twice already");
  });
});

describe("a check that still fails after a recovery", () => {
  const failing: Rule = {
    on: /^history A-1/,
    reply: { ok: false, errors: ["the head is wrong"] },
  };
  const unrepaired: Rule = { on: /^verify /, reply: { ok: false, errors: ["still wrong"] } };
  const recoveries = (run: Awaited<ReturnType<typeof runImplement>>) =>
    run.calls.filter((c) => c.label === "recover A-1 unexpected-git-history");

  test("calls the recovery role once more with Opus, told what is left, then stops", async () => {
    const run = await runImplement({ rules: [failing, unrepaired] });
    expectEveryImplementCheck(run);
    expect(recoveries(run).map((c) => c.model)).toEqual(["sonnet", "opus"]);
    expect(recoveries(run)[1]?.prompt).toContain("still wrong");
    expect(recoveries(run)[1]?.prompt).toContain("An earlier recovery of A-1");
    // an earlier call may have settled its own failure, so it is not said to have failed
    expect(recoveries(run)[1]?.prompt).toContain("When this call is about the same failure");
    expect(run.out?.stoppedLanes.map((l) => l.unit)).toContain("A-1");
  });

  test("reads the commits of a join by their trailers when the integrator gave a wrong sha", async () => {
    const run = await runImplement({
      table: forkTable(),
      rules: [
        {
          on: /^remap F-5 join$/,
          reply: { ok: false, units: [], errors: ["not the new commits"] },
        },
      ],
    });
    const again = unitJson(callOf(run, "remap F-5 join again")) as {
      units: { unit: string; new?: string }[];
    };
    // the sha that the integrator reported is what failed: git is asked for the commits
    expect(again.units.length).toBeGreaterThan(0);
    expect(again.units.map((u) => u.new)).toEqual(again.units.map(() => undefined));
  });

  test("goes on when the lane that the recovery wrote again passes the repair check", async () => {
    const run = await runImplement({ rules: [failing] });
    expectEveryImplementCheck(run);
    expect(recoveries(run)).toHaveLength(1);
    expect(labels(run)).toContain("impl A-1");
    expect(run.out?.stoppedLanes).toEqual([]);
  });
});
