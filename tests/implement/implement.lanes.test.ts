// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import { mostAtOnce } from "../support/checks.ts";
import type { Call, Rule } from "../support/runtime.ts";
import { cleanupCommands, expectEveryImplementCheck, stepJson } from "./checks.ts";
import { built, callOf, isExec, isHeavy, labels, promptOf, unitJson } from "./facts.ts";
import { REPO, removeTemps, runImplement } from "./support.ts";
import type { ImplementRun } from "./support.ts";
import {
  forkOfCrossLaneTable,
  forkTable,
  oneForkTable,
  planTable,
  queueTable,
  startedTable,
  forkWaitsTable,
  twoLinesTable,
  unit,
  valveTable,
} from "./tables.ts";

afterAll(removeTemps);

/** The starts and replies of a run in the order of their ticks. */
const events = (run: ImplementRun) =>
  run.calls
    .flatMap((c) => [
      { at: c.start, start: c.label },
      { at: c.end, reply: c.label },
    ])
    .sort((a, b) => a.at - b.at);
/** The most lanes in progress, from the start of their worktree to the start of their end clean. */
const lanesAtOnce = (run: ImplementRun) => {
  let n = 0;
  let most = 0;
  for (const e of events(run)) {
    if (e.start && /^worktree [LW]/.test(e.start)) most = Math.max(most, ++n);
    if (e.start?.startsWith("clean ") && e.start.endsWith(" end")) n--;
  }
  return most;
};
/** The most units at once, from their feedback copy to their record. */
const unitsAtOnce = (run: ImplementRun) => {
  let n = 0;
  let most = 0;
  for (const e of events(run)) {
    if (e.start && /^feedback [A-Z]/.test(e.start) && !e.start.startsWith("feedback PR"))
      most = Math.max(most, ++n);
    if (e.reply && /^record \S+$/.test(e.reply)) n--;
  }
  return most;
};
/** The queue scenarios give a heavy job time, so that the jobs of the lanes overlap. */
const slowHeavy = (c: Call) => (isHeavy(c) ? 20 : 1);
const integrated = (run: ImplementRun) => run.out?.prs.map((p) => p.integrated);

describe("the queues", () => {
  test("of lanes start the waited-for lanes first and hold four at once", async () => {
    // the agent limits are raised so that maxHeavy alone holds the heavy jobs
    const run = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxAgents: 10, maxExec: 10 },
    });
    expectEveryImplementCheck(run);
    const all = labels(run);
    expect(
      all
        .filter((x) => x.startsWith("worktree L"))
        .map((x) => x.split(" ")[1])
        .join(),
    ).toBe("L3,L2,L1,L5,L6,L4");
    expect(lanesAtOnce(run)).toBe(4);
    expect(all.indexOf("worktree L6")).toBeGreaterThan(all.findIndex((x) => x.endsWith(" end")));
    expect(mostAtOnce(run.calls, isHeavy)).toBe(4);
    expect(unitsAtOnce(run)).toBe(4);
    for (const lane of ["L1", "L2", "L3", "L4", "L5", "L6"])
      expect(unitJson(callOf(run, `clean ${lane} end`)).mode).toBe("all");
    expect(integrated(run)).not.toContain(false);
  });

  test("of units hold maxUnits at once", async () => {
    const run = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxUnits: 2 },
    });
    expectEveryImplementCheck(run);
    expect(unitsAtOnce(run)).toBe(2);
    expect(integrated(run)).not.toContain(false);
  });

  test("of units hold maxUnits of the project file, and the input wins", async () => {
    const byProject = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      edit: (a) => {
        a.project.maxUnits = 2;
      },
    });
    expectEveryImplementCheck(byProject);
    expect(unitsAtOnce(byProject)).toBe(2);
    const byInput = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxUnits: 1 },
      edit: (a) => {
        a.project.maxUnits = 2;
      },
    });
    expect(unitsAtOnce(byInput)).toBe(1);
  });

  test("of one unit at once still start every lane", async () => {
    const run = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxLanes: 6, maxUnits: 1 },
    });
    expectEveryImplementCheck(run);
    expect(unitsAtOnce(run)).toBe(1);
    expect(lanesAtOnce(run)).toBe(6);
    expect(integrated(run)).not.toContain(false);
  });

  test("of heavy jobs hold maxHeavy at once", async () => {
    const run = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxHeavy: 2 },
    });
    expectEveryImplementCheck(run);
    expect(mostAtOnce(run.calls, isHeavy)).toBe(2);
    expect(integrated(run)).not.toContain(false);
  });
});

test("a lane that waits for a lane not started opens the limit once and warns", async () => {
  const run = await runImplement({ table: valveTable(), args: { maxLanes: 1 } });
  expectEveryImplementCheck(run, { except: ["noValveWithoutANeed"] });
  expect(
    run.out?.planWarnings.some((w) =>
      /waited for the lane W1, which had not started, so it started over the limit of 1 lanes/.test(
        w.warning,
      ),
    ),
  ).toBe(true);
  expect(labels(run).filter((x) => x.startsWith("worktree W"))).toEqual([
    "worktree W2",
    "worktree W1",
    "worktree W3",
  ]);
  expect(run.out?.prs[0]?.integrated).toBe(true);
});

test("low disk on a lane brings the recovery role before the clean runs again", async () => {
  const run = await runImplement({
    table: planTable(),
    rules: [
      {
        on: /^clean Q-1$/,
        reply: {
          ok: true,
          stop: true,
          message: "free 1 GB is below minFreeGB 5",
          freeBefore: 1,
          freeAfter: 1,
          removedBytes: 0,
          removed: [],
          kept: [],
          errors: [],
        },
      },
    ],
  });
  expectEveryImplementCheck(run);
  const all = labels(run);
  expect(all.indexOf("clean Q-1")).toBeLessThan(all.indexOf("recover Q-1 low-disk"));
  expect(all.indexOf("recover Q-1 low-disk")).toBeLessThan(all.indexOf("clean Q-1 again"));
});

describe("a fork branch", () => {
  /** The branch runs in its child worktree beside the lane, and its join merges it in order. */
  function expectJoined(run: ImplementRun): void {
    const all = labels(run);
    const at = (x: string) => all.indexOf(x);
    expect((stepJson(callOf(run, "worktree W+x")).command as string[]).slice(2)).toEqual([
      REPO,
      run.runDir,
      `${REPO}/tools/setup.sh`,
      "vmockfork",
      "W+x",
      "sha-F-1",
    ]);
    expect(at("worktree W+x")).toBeGreaterThan(at("record F-1"));
    for (const x of ["impl F-2", "impl F-3"])
      expect(promptOf(run, x)).toContain(`${run.runDir}/wt/W+x `);
    expect(promptOf(run, "impl F-4")).toContain(`${run.runDir}/wt/W `);
    expect(at("impl F-4")).toBeLessThan(at("record F-2"));
    expect(promptOf(run, "integrate F-5 join")).toContain(
      '[{"unit":"F-2","sha":"sha-F-2"},{"unit":"F-3","sha":"sha-F-3"}]',
    );
    expect(at("integrate F-5 join")).toBeGreaterThan(Math.max(at("record F-4"), at("record F-3")));
    const order = [
      "integrate F-5 join",
      "remap F-5 join",
      "checks F-5-join-c1",
      "remap F-5-join read",
      "clean W+x join",
      "impl F-5",
    ].map(at);
    expect(order.every((x, i) => x >= 0 && (i === 0 || x > (order[i - 1] ?? 0)))).toBe(true);
    expect(unitJson(callOf(run, "clean W+x join")).mode).toBe("all");
    const remap = unitJson(callOf(run, "remap F-5 join")) as { units: Array<{ new: string }> };
    expect(remap.units.map((u) => u.new).join()).toBe("sha-F-2',sha-F-3'");
    // the PR order is the order of the commits after the join, and the dependent lane is rebased
    const before = unitJson(callOf(run, "point PR1 before")) as { units: Array<{ unit: string }> };
    expect(before.units.map((u) => u.unit).join()).toBe("F-1,F-4,F-2,F-3,F-5");
    expect(promptOf(run, "integrate V-1 rebase")).toMatch(
      /The new base: the commit of F-5, sha-F-5'*\. The old base: m0\./,
    );
    expect(all).not.toContain("integrate V-2 rebase");
    expect(promptOf(run, "integrate PR2")).toMatch(
      /onto the final tip of the PR below, feature\/f-1\./,
    );
    expect(integrated(run)).not.toContain(false);
    expect(cleanupCommands(run)).toContain(`rm -rf ${run.runDir}/target-W+x`);
    expect(promptOf(run, "integrate PR1")).toContain(
      `"commits":[{"unit":"F-1","sha":"sha-F-1"},{"unit":"F-4","sha":"sha-F-4"},{"unit":"F-2","sha":"sha-F-2'"},{"unit":"F-3","sha":"sha-F-3'"},{"unit":"F-5","sha":"sha-F-5"}]`,
    );
  }

  test("joins without Opus and without a review when nothing conflicts", async () => {
    const run = await runImplement({ table: forkTable() });
    expectEveryImplementCheck(run);
    expectJoined(run);
    expect(labels(run)).not.toContain("integrate F-5 join opus");
    expect(labels(run).filter((x) => x.startsWith("review F-5-join "))).toEqual([]);
  });

  test("with a conflict Sonnet cannot solve brings Opus and a review of the join", async () => {
    const conflict: Rule[] = [
      {
        on: /^integrate F-5 join$/,
        reply: {
          ok: false,
          commits: [],
          conflicts: [],
          unsolved: "F-2 and F-4 both change the reveal queue",
          note: "",
        },
      },
      {
        on: /^integrate F-5 join opus$/,
        reply: (c) => ({
          ok: true,
          commits: [...c.prompt.matchAll(/\{"unit":"([^"]+)","sha":"([^"]+)"\}/g)].map((m) => ({
            unit: m[1],
            old: m[2],
            new: `${m[2]}'`,
          })),
          conflicts: [
            {
              file: "mods/F-4/src/lib.rs",
              resolution: "kept both queues",
              beyondMarkers: true,
              paths: ["mods/F-4/src/mod.rs"],
            },
          ],
          unsolved: "",
          note: "",
        }),
      },
    ];
    const run = await runImplement({ table: forkTable(), rules: conflict });
    expectEveryImplementCheck(run);
    expectJoined(run);
    const all = labels(run);
    expect(all.indexOf("integrate F-5 join opus")).toBeGreaterThan(
      all.indexOf("guard integrate F-5 join"),
    );
    expect(
      run.out?.judgments.some(
        (j) =>
          j.kind === "integration" &&
          /kept both queues \(beyond the conflict markers: mods\/F-4\/src\/mod\.rs\)/.test(
            j.decision,
          ),
      ),
    ).toBe(true);
    expect(all.indexOf("review F-5-join sonnet 1")).toBeGreaterThan(all.indexOf("remap F-5 join"));
    expect(all).not.toContain("consult F-5");
  });
});

const specRule = (on: RegExp): Rule => ({
  on,
  reply: (c) => ({
    ok: true,
    commits: [...c.prompt.matchAll(/\{"unit":"([^"]+)","sha":"([^"]+)"\}/g)].map((m) => ({
      unit: m[1],
      old: m[2],
      new: `${m[2]}'`,
    })),
    conflicts: [],
    specConflicts: [
      { file: "mods/C-1/src/lib.rs", behaviours: "B-1 reveals at once, C-1 queues; kept B-1" },
    ],
    unsolved: "",
    note: "",
  }),
});

test("a conflict between two designs is kept as the base and repaired by the review of the line's commits", async () => {
  const table = twoLinesTable();
  table.units.splice(2, 0, unit("A-0", "WA"));
  table.prs[0]?.units.push("A-0");
  const run = await runImplement({ table, rules: [specRule(/^integrate A-1 rebase$/)] });
  expectEveryImplementCheck(run);
  const all = labels(run);
  expect(all).toContain("review A-1-rebase sonnet 1");
  expect(promptOf(run, "review A-1-rebase sonnet 1")).toContain("B-1 reveals at once");
  expect(all).not.toContain("consult A-1");
  expect(
    run.out?.judgments.some(
      (j) =>
        j.kind === "integration" &&
        /kept B-1 \(the review that follows repairs it\)/.test(j.decision),
    ),
  ).toBe(true);
  expect(integrated(run)).not.toContain(false);
});

test("a conflict between two designs with no commit of the line yet goes to the implementer of the unit", async () => {
  const run = await runImplement({
    table: twoLinesTable(),
    rules: [specRule(/^integrate A-1 rebase$/)],
  });
  expectEveryImplementCheck(run);
  expect(promptOf(run, "impl A-1")).toContain("B-1 reveals at once");
  expect(labels(run)).not.toContain("consult A-1");
  expect(integrated(run)).not.toContain(false);
});

test("a rebase onto a PR whose stage started replays none of its commits", async () => {
  const run = await runImplement({
    table: startedTable(),
    rules: ({ calls, until }) => [
      {
        on: /^impl B-1$/,
        reply: async () => {
          await until(() => calls.some((c) => c.label === "integrate PR1"));
          return { report: "", changedPaths: ["a"], outsideFiles: [], questions: [], commands: [] };
        },
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(promptOf(run, "integrate A-2 rebase")).toMatch(
    /The new base: the PR branch feature\/s-2, feature\/s-2\. The old base: sha-A-1'*\. The commits of the line that are already there, in their order: \[\]\./,
  );
  expect(labels(run).indexOf("integrate A-2 rebase")).toBeGreaterThan(
    labels(run).indexOf("point PR2 after"),
  );
  expect(labels(run)).not.toContain("consult A-2");
  expect(integrated(run)).not.toContain(false);
});

test("a unit that needs two lanes is rebased onto one and picks the other, without waiting for a PR", async () => {
  const run = await runImplement({ table: twoLinesTable() });
  expectEveryImplementCheck(run);
  const prompt = promptOf(run, "integrate A-1 rebase");
  expect(prompt).toMatch(/The new base: the commit of [BC]-1, sha-[BC]-1'*\./);
  expect(prompt).toMatch(/Pick these commits of other lanes onto the new base first/);
  expect(prompt.match(/\{"unit":"[BC]-1","sha":"sha-[BC]-1'*"\}/g)).toHaveLength(1);
  expect(labels(run)).not.toContain("consult A-1");
  expect(labels(run).indexOf("integrate A-1 rebase")).toBeLessThan(
    labels(run).indexOf("integrate PR1"),
  );
  expect(integrated(run)).not.toContain(false);
});

test("an error that gets out of a line stops its lane in the report and the other lanes go on", async () => {
  const run = await runImplement({
    table: twoLinesTable(),
    rules: [
      {
        on: /^clean B-1$/,
        reply: () => {
          throw new Error("the clean broke");
        },
      },
    ],
  });
  expect(run.out).toBeDefined();
  expect(
    run.out?.stoppedLanes.some((x) => x.lane === "WB" && /the clean broke/.test(x.reason)),
  ).toBe(true);
  expect(labels(run)).toContain("record C-1");
  // B-1 was recorded before its clean broke, so the lanes that need it go on
  expect(labels(run)).toContain("record A-1");
});

describe("the agent limits", () => {
  test("maxAgents holds the agents of every role at once", async () => {
    const run = await runImplement({
      table: queueTable(),
      delay: slowHeavy,
      args: { maxAgents: 3 },
    });
    expectEveryImplementCheck(run);
    expect(mostAtOnce(run.calls, () => true)).toBe(3);
  });

  test("maxExec holds the agents that run code at once", async () => {
    const run = await runImplement({ table: queueTable(), delay: slowHeavy, args: { maxExec: 1 } });
    expectEveryImplementCheck(run);
    expect(mostAtOnce(run.calls, isExec)).toBe(1);
  });

  test("maxAgents 1 alone lowers the default maxExec to 1", async () => {
    const run = await runImplement({ args: { maxAgents: 1 } });
    expectEveryImplementCheck(run);
    expect(mostAtOnce(run.calls, () => true)).toBe(1);
  });

  test("a worktree runner counts against maxExec", async () => {
    const run = await runImplement({
      table: queueTable(),
      // long worktree setups, so that the work of the started lanes would run beside them
      delay: (c) => (c.label.startsWith("worktree ") ? 20 : slowHeavy(c)),
      args: { maxExec: 1 },
    });
    expectEveryImplementCheck(run);
    expect(mostAtOnce(run.calls, isExec)).toBe(1);
  });

  test("an agent that only reads starts while the agents that run code fill maxExec", async () => {
    // the first implementer fills maxExec 1 and replies only once an agent that only reads has
    // started after it
    const run = await runImplement({
      table: queueTable(),
      args: { maxExec: 1 },
      rules: ({ calls, until }) => [
        {
          on: /^impl /,
          nth: 1,
          reply: async (c) => {
            await until(() => calls.some((k) => !isExec(k) && k.start > c.start));
            return built();
          },
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(run.error).toBeNull();
  });
});

test("maxOpus 1 runs one Opus agent at a time", async () => {
  const run = await runImplement({ args: { maxOpus: 1 } });
  expectEveryImplementCheck(run);
  expect(mostAtOnce(run.calls, (c) => c.model === "opus")).toBe(1);
});

test("a resume keeps the fork units of a join that an earlier run made", async () => {
  const done = (id: string) => ({ lane: "W", sha: `sha-${id}`, subject: `msg ${id}`, extra: "" });
  const run = await runImplement({
    table: forkTable(),
    args: {
      done: Object.fromEntries(["F-1", "F-2", "F-3", "F-4", "F-5"].map((i) => [i, done(i)])),
    },
  });
  expectEveryImplementCheck(run);
  const remap = unitJson(callOf(run, "remap PR1 W")) as { units: Array<{ unit: string }> };
  expect(remap.units.map((u) => u.unit).sort()).toEqual(["F-1", "F-2", "F-3", "F-4", "F-5"]);
});

test("the first unit of a fork waits for the PR of the unit it needs, as a unit of a lane does", async () => {
  const run = await runImplement({
    table: forkWaitsTable(),
    // Y-3 is slow, so PR2 is built long after Y-2 has its commit
    delay: (c) => (c.label === "impl Y-3" ? 400 : 1),
  });
  expectEveryImplementCheck(run);
  const all = labels(run);
  expect(all).toContain("integrate W-2 rebase");
  expect(all.indexOf("integrate W-2 rebase")).toBeGreaterThan(all.indexOf("point PR2 after"));
  expect(promptOf(run, "integrate W-2 rebase")).toContain("the PR branch feature/w-2");
});

test("a resume takes a fork that was joined before its join unit finished as joined", async () => {
  const done = (id: string, sha: string) => ({ lane: "L", sha, subject: `msg ${id}`, extra: "" });
  const run = await runImplement({
    table: oneForkTable(),
    args: {
      done: {
        "L-1": done("L-1", "sha-L-1"),
        "L-3": done("L-3", "sha-L-3"),
        "L-2": done("L-2", "sha-L-2-joined"),
      },
      joined: ["L+x"],
    },
  });
  expectEveryImplementCheck(run);
  expect(labels(run)).not.toContain("integrate L-4 join");
  expect((unitJson(callOf(run, "history L-4")) as { head: string }).head).toBe("sha-L-2-joined");
});

describe("a resume of a lane that an earlier run rebased onto other lanes", () => {
  const done = (id: string, lane: string) => ({
    lane,
    sha: `sha-${id}`,
    subject: `msg ${id}`,
    extra: "",
  });
  /** The PRs of the plan table that an earlier run built, with the commits of their units. */
  const donePrs = (prs: Record<string, string[]>) =>
    Object.fromEntries(
      Object.entries(prs).map(([pr, ids]) => [
        pr,
        { commits: ids.map((id) => ({ unit: id, sha: `sha-${id}`, message: `msg ${id}` })) },
      ]),
    );
  /** W3 was rebased onto the commits of W1 (R-1 needs P-4); only R-2 is left. */
  const resume = (covered?: Record<string, string[]>, prs?: Record<string, string[]>) =>
    runImplement({
      table: planTable(),
      args: {
        done: {
          "P-1": done("P-1", "W1"),
          "P-2": done("P-2", "W1"),
          "P-3": done("P-3", "W1"),
          "P-4": done("P-4", "W1"),
          "Q-1": done("Q-1", "W2"),
          "Q-2": done("Q-2", "W2"),
          "R-1": done("R-1", "W3"),
        },
        ...(covered ? { covered } : {}),
        ...(prs ? { donePrs: donePrs(prs) } : {}),
      },
    });

  test("does not integrate the units that its line holds already", async () => {
    const run = await resume({ W3: ["P-1", "P-2", "P-3", "P-4"] });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("impl R-2");
    expect(labels(run)).not.toContain("integrate R-2 rebase");
  });

  test("integrates them again without what the input says the line holds", async () => {
    const run = await resume();
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("integrate R-2 rebase");
  });

  test("keeps what the input says the line holds when a PR below was built", async () => {
    const run = await resume({ W3: ["P-1", "P-2", "P-3", "P-4"] }, { PR1: ["P-1", "P-2"] });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("impl R-2");
    expect(labels(run)).not.toContain("integrate R-2 rebase");
  });

  test("does not take a built PR as held by a line that the input does not name", async () => {
    const run = await resume({}, { PR1: ["P-1", "P-2"], PR2: ["P-3", "P-4", "Q-1", "Q-2"] });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("integrate R-2 rebase");
  });
});

describe("a fork branch of a lane that was rebased onto another lane", () => {
  test("starts at the commit that holds it, so its first unit does not integrate it again", async () => {
    const run = await runImplement({ table: forkOfCrossLaneTable() });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("integrate L-1 rebase");
    expect(labels(run)).toContain("impl L-2");
    expect(labels(run)).not.toContain("integrate L-2 rebase");
  });

  test("still integrates what its first unit needs and the commit does not hold", async () => {
    const run = await runImplement({ table: forkOfCrossLaneTable(["Y-1"]) });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("integrate L-2 rebase");
  });
});

describe("a resume of lines that an earlier run made", () => {
  const done = (id: string) => ({ lane: "W", sha: `sha-${id}`, subject: `msg ${id}`, extra: "" });
  const all = Object.fromEntries(["F-1", "F-2", "F-3", "F-4", "F-5"].map((i) => [i, done(i)]));

  test("removes a fork line whose units are all done, as the last cleanup removes the others", async () => {
    const run = await runImplement({ table: forkTable(), args: { done: all, madeLines: ["W+x"] } });
    expectEveryImplementCheck(run);
    const cmds = cleanupCommands(run);
    expect(cmds.some((c) => /^git branch -D lane\/\S+\/W\+x$/.test(c))).toBe(true);
  });

  test("leaves it, as before, without the input that names it", async () => {
    const run = await runImplement({ table: forkTable(), args: { done: all } });
    expectEveryImplementCheck(run);
    expect(cleanupCommands(run).some((c) => c.endsWith("W+x"))).toBe(false);
  });

  test("checks the history of a rebased lane from the commit it sits on", async () => {
    const sha = "c".repeat(40);
    const run = await runImplement({
      table: planTable(),
      args: {
        done: Object.fromEntries(["P-1", "P-2", "P-3", "P-4"].map((i) => [i, done(i)])),
        baseOf: { W3: sha },
      },
    });
    expectEveryImplementCheck(run);
    expect((unitJson(callOf(run, "history R-1")) as { head: string }).head).toBe(sha);
  });
});

describe("a runner that leaves the units out of the reply of the remap", () => {
  const short = { ok: true, errors: [], units: [], below: "" };

  test("is asked again, and the tool reads the commits by their trailers", async () => {
    const run = await runImplement({
      table: forkTable(),
      rules: [{ on: /^remap \S+ join$/, nth: [1], reply: short }],
    });
    expectEveryImplementCheck(run);
    const calls = run.calls.filter((c) => /^remap \S+ join/.test(c.label));
    expect(calls.map((c) => c.label.split(" ").slice(3).join(" "))).toEqual(["", "copy"]);
    const again = unitJson(calls[1]) as { units: { new?: string }[] };
    expect(again.units.every((u) => u.new === undefined)).toBe(true);
    expect(run.out?.stoppedLanes).toEqual([]);
  });

  test("is not taken as recorded when it leaves them out again", async () => {
    const run = await runImplement({
      table: forkTable(),
      rules: [{ on: /^remap \S+ join/, reply: short }],
    });
    expect(run.out?.stoppedLanes.length).toBeGreaterThan(0);
  });
});
