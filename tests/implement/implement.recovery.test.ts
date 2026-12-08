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
import type { Table } from "./support.ts";
import { forkTable, unit } from "./tables.ts";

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
    expect(
      run.calls.filter((c) => c.label === "recover C-4 stopped-lane").map((c) => c.model),
    ).toEqual(["sonnet", "opus"]);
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
    expect(run.out?.failedUnits.find((f) => f.unit === "A-1")?.reason).toContain(
      "repairs and last chances together",
    );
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

describe("what a recovery leaves in the record of a lane", () => {
  const threeUnits = (): Table => ({
    version: "vmockthree",
    prs: [{ id: "P1", branch: "feature/m-p1", units: ["L-1", "L-2", "L-3"] }],
    units: ["L-1", "L-2", "L-3"].map((id) => unit(id, "L")),
  });
  const blocked = (id: string, times = [1]): Rule => ({
    on: new RegExp(`^impl ${id}$`),
    nth: times,
    reply: built({ changedPaths: [], blocked: "the lane is wrong" }),
  });
  const choose = (id: string, fields: Reply): Rule => ({
    on: new RegExp(`^consult ${id}`),
    reply: (c) => consultAnswer(c, { repair: "fix it", contains: [], ...fields }),
  });
  const done = (lane: string, id: string) => ({
    lane,
    sha: `sha-${id}`,
    subject: `msg ${id}`,
    extra: "",
  });

  test("a repair is held to the commits of other lanes that the line had", async () => {
    const run = await runImplement({
      args: { done: { "D-1": done("WD", "D-1") }, covered: { WC: ["D-1"] } },
      rules: [blocked("A-1"), choose("A-1", { choice: "repair" })],
    });
    const input = unitJson(callOf(run, "verify A-1")) as { contains: { unit: string }[] };
    expect(input.contains.map((c) => c.unit)).toEqual(["D-1"]);
  });

  test("a unit of the same lane that a fork holds is not taken as one of another lane", async () => {
    const run = await runImplement({
      table: forkTable(),
      args: { done: { "F-1": done("W", "F-1") } },
      rules: [
        blocked("F-2", [1, 2]),
        choose("F-2", { choice: "repair" }),
        { on: /^verify F-2$/, reply: { ok: true, units: [], holds: ["F-1"], errors: [] } },
      ],
    });
    const second = run.calls.filter((c) => c.label === "verify F-2")[1];
    expect((unitJson(second) as { contains: unknown[] }).contains).toEqual([]);
  });

  test("a rewind after a repair goes back to the commits that the repair wrote", async () => {
    const run = await runImplement({
      table: threeUnits(),
      rules: [
        blocked("L-2"),
        choose("L-2", { choice: "repair" }),
        {
          on: /^verify L-2$/,
          reply: {
            ok: true,
            units: [{ unit: "L-1", new: "sha-L-1-written", subject: "msg L-1" }],
            holds: ["L-1"],
            errors: [],
          },
        },
        blocked("L-3"),
        choose("L-3", { choice: "rewind", target: "L-2" }),
      ],
    });
    expect(promptOf(run, "recover L-3 rewind")).toContain("reset the worktree to sha-L-1-written");
    // a second try must not move the reference that the first one made
    expect(promptOf(run, "recover L-3 rewind")).toContain("only when it does not exist yet");
  });

  test("a rewind that the decision agent chooses at a last chance is carried out", async () => {
    const run = await runImplement({
      table: threeUnits(),
      rules: [
        { on: /^history L-2$/, nth: [1], reply: { ok: false, errors: ["the head is wrong"] } },
        { on: /^recover L-2 unexpected-git-history$/, reply: recovered("look at L-1") },
        { on: /^consult L-2/, nth: [1], reply: (c) => consultAnswer(c, { choice: "stop" }) },
        { on: /^recover L-2 last-chance$/, nth: [1], reply: recovered("go back to L-1") },
        choose("L-2", { choice: "rewind", target: "L-1" }),
      ],
    });
    expect(labels(run)).toContain("recover L-2 rewind");
    expect(run.out?.stoppedLanes).toEqual([]);
  });

  test("a PR chain waits for a lane while a rewind is carried out on it", async () => {
    const run = await runImplement({
      table: {
        version: "vmockrewind",
        prs: [
          { id: "P1", branch: "feature/r-1", units: ["A-1", "B-1"] },
          { id: "P2", branch: "feature/r-2", units: ["A-2"] },
        ],
        units: [unit("A-1", "A"), unit("A-2", "A"), unit("B-1", "B")],
      },
      // B-1 finishes the units of P1 while the recovery role goes back on lane A
      delay: (c) => (c.label === "impl B-1" ? 100 : c.label === "recover A-2 rewind" ? 500 : 1),
      rules: [
        { on: /^impl A-2$/, nth: [1], reply: built({ changedPaths: [], blocked: "wrong" }) },
        choose("A-2", { choice: "rewind", target: "A-1" }),
      ],
    });
    const worked = callOf(run, "recover A-2 rewind");
    expect(worked).toBeDefined();
    const chains = run.calls.filter((c) => c.label === "integrate P1");
    expect(chains.every((c) => c.start > (worked?.end ?? Infinity))).toBe(true);
  });

  test("a PR chain waits for a lane while the recovery role works on it", async () => {
    const run = await runImplement({
      table: {
        version: "vmockwait",
        prs: [
          { id: "P1", branch: "feature/w-1", units: ["A-1", "B-1"] },
          { id: "P2", branch: "feature/w-2", units: ["A-2"] },
        ],
        units: [unit("A-1", "A"), unit("A-2", "A"), unit("B-1", "B")],
      },
      // B-1 finishes the units of P1 while the recovery role is still at work on lane A
      delay: (c) =>
        c.label === "impl B-1" ? 100 : c.label === "recover A-2 last-chance" ? 500 : 1,
      rules: [
        { on: /^history A-2$/, nth: [1], reply: { ok: false, errors: ["the head is wrong"] } },
        { on: /^recover A-2 unexpected-git-history$/, reply: recovered("look") },
        { on: /^consult A-2/, nth: [1], reply: (c) => consultAnswer(c, { choice: "stop" }) },
        { on: /^recover A-2 last-chance$/, reply: recovered("") },
      ],
    });
    const worked = callOf(run, "recover A-2 last-chance");
    expect(callOf(run, "integrate P1")?.start).toBeGreaterThan(worked?.end ?? Infinity);
  });
});

describe("a lane that would stop goes to the recovery role first", () => {
  type Run = Awaited<ReturnType<typeof runImplement>>;
  const callsOf = (run: Run, label: RegExp) => run.calls.filter((c) => label.test(c.label));
  const stopped = (run: Run) => run.out?.stoppedLanes.map((l) => l.unit);
  const blockedOnce: Rule = {
    on: /^impl A-1$/,
    nth: [1],
    reply: built({ changedPaths: [], blocked: "the lane has the wrong base" }),
  };
  const choose = (choice: string): Rule => ({
    on: /^consult A-1/,
    reply: (c) => consultAnswer(c, { choice, repair: "fix it", contains: [] }),
  });
  const lastChance: Rule = { on: /^recover A-1 last-chance$/, reply: recovered("") };

  test("and the unit starts again when it can repair what a stop of the decision agent left", async () => {
    const run = await runImplement({ rules: [blockedOnce, choose("stop"), lastChance] });
    expectEveryImplementCheck(run);
    const all = labels(run);
    expect(all.indexOf("verify A-1")).toBeGreaterThan(all.indexOf("recover A-1 last-chance"));
    expect(all.filter((l) => l === "impl A-1")).toHaveLength(2);
    expect(stopped(run)).toEqual([]);
    expect(run.out?.failedUnits).toEqual([]);
  });

  test("and stops after two tries when it cannot", async () => {
    const run = await runImplement({ rules: [blockedOnce, choose("stop")] });
    expectEveryImplementCheck(run);
    expect(callsOf(run, /^recover A-1 last-chance$/).map((c) => c.model)).toEqual([
      "sonnet",
      "opus",
    ]);
    expect(stopped(run)).toContain("A-1");
    // the edits may be out of the worktree already: the report says where they would be
    expect(run.out?.failures.some((f) => /rescued\/A-1-stop-\d+\.patch/.test(f.what))).toBe(true);
    // a second try must not write over what a first one saved
    expect(callsOf(run, /^recover A-1 last-chance$/)[1]?.prompt).toContain(
      "only when that file does not exist",
    );
  });

  test("also for a stop that is thrown out of the unit", async () => {
    const run = await runImplement({
      rules: [
        { on: /^history A-1$/, reply: { ok: false, errors: ["the head is wrong"] } },
        { on: /^recover A-1 unexpected-git-history$/, reply: recovered("move A-1") },
        { on: /^consult A-1/, nth: [1], reply: (c) => consultAnswer(c, { choice: "stop" }) },
        lastChance,
      ],
    });
    expect(callsOf(run, /^recover A-1 last-chance$/)).toHaveLength(1);
    expect(stopped(run)).toEqual([]);
  });

  test("saves edits a second time with Opus when the first save fails", async () => {
    const run = await runImplement({
      rules: [
        blockedOnce,
        choose("skip"),
        { on: /^discard /, reply: { ok: false, note: "the patch could not be written" } },
      ],
    });
    expect(callsOf(run, /^discard /).map((c) => c.model)).toEqual(["sonnet", "opus"]);
  });

  test("makes a worktree again after it repaired what was in the way", async () => {
    const run = await runImplement({
      rules: [{ on: /^worktree WA$/, nth: [1], reply: { ok: false, note: "the path is taken" } }],
    });
    expectEveryImplementCheck(run);
    // a lane has no feedback copy of its own: the call is made for its first unit
    expect(callsOf(run, /^recover A-2 worktree-not-made$/)).toHaveLength(1);
    expect(stopped(run)).toEqual([]);
  });

  test("stops only that lane when the recovery of its worktree is stopped or refused", async () => {
    const run = await runImplement({
      rules: [
        { on: /^worktree WA$/, reply: { ok: false, note: "the path is taken" } },
        { on: /^recover A-2 worktree-not-made$/, reply: recovered("A-2 is not needed") },
        { on: /^consult A-2/, reply: (c) => consultAnswer(c, { choice: "stop" }) },
      ],
    });
    expect(run.out?.stoppedLanes.map((l) => l.lane)).toContain("WA");
    const refused = await runImplement({
      rules: [
        { on: /^worktree WA$/, reply: { ok: false, note: "the path is taken" } },
        {
          on: /^guard recover A-2 worktree-not-made$/,
          reply: { ok: false, errors: ["main moved"] },
        },
      ],
    });
    expect(refused.out?.refusedOperations).toHaveLength(1);
    expect(refused.out?.stoppedLanes.map((l) => l.lane)).toContain("WA");
  });

  test("works outside the checkout of the owner when it clears the way for a worktree", async () => {
    const run = await runImplement({
      rules: [{ on: /^worktree WA$/, nth: [1], reply: { ok: false, note: "the path is taken" } }],
    });
    const prompt = promptOf(run, "recover A-2 worktree-not-made");
    expect(prompt).toMatch(/^Work in the worktree \/tmp\//);
    expect(prompt).toMatch(/git -C \S*fixtures worktree/);
  });

  test("gives a unit resumed at review a repair that does not ask for the commit it took out", async () => {
    const run = await runImplement({
      args: {
        done: {
          "A-1": { lane: "WA", sha: "sha-A-1", subject: "msg A-1", extra: "", at: "review" },
        },
      },
      rules: [
        { on: /^tip A-1/, nth: [1, 2], reply: { ok: false, note: "", detail: ["x"] } },
        choose("repair"),
      ],
    });
    const input = unitJson(callOf(run, "verify A-1")) as { units: { unit: string }[] };
    expect(input.units.map((u) => u.unit)).not.toContain("A-1");
    // its commit leaves the line with the repair, so it is saved and put back like its edits
    expect(callsOf(run, /^discard A-1-repair/)[0]?.prompt).toMatch(/the commits after \S+ under/);
    expect(promptOf(run, "restore A-1")).toContain("/commits");
    expect(labels(run)).toContain("impl A-1");
    expect(stopped(run)).toEqual([]);
  });
});
