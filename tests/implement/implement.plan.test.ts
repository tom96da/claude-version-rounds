// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Call, Reply, Rule } from "../support/runtime.ts";
import { expectEveryImplementCheck, stepJson } from "./checks.ts";
import {
  asking,
  built,
  C3DEPS,
  callOf,
  changes,
  dead,
  labels,
  nth,
  promptOf,
  way,
} from "./facts.ts";
import { DECIDED, consultAnswer, dependentsOf, removeTemps, runImplement } from "./support.ts";
import type { ImplementRun } from "./support.ts";
import { afterTable, planTable } from "./tables.ts";

afterAll(removeTemps);

type Way = { unit: string; way: string; missing: string; instead: string; after?: string };
/** A consultation answer that gives its own way for each dependent the ticket lists. */
const withWays = (
  c: Call,
  fields: Reply,
  ways: (deps: Array<{ unit: string }>) => Way[],
): Reply => ({
  ...consultAnswer(c, fields),
  ...(c.opts.schema?.properties?.["dependents"]
    ? { dependents: ways(dependentsOf(c.prompt)) }
    : {}),
});
const consult = (label: string, fields: Reply): Rule => ({
  on: new RegExp(`^consult ${label}$`),
  reply: (c) => consultAnswer(c, fields),
});
/** The units of a PR in the last plan file the run wrote. */
const prOf = (run: ImplementRun, id: string) =>
  run.planChecks
    .at(-1)
    ?.plan?.prs.find((p) => p.id === id)
    ?.units.join();
const lastPlan = (run: ImplementRun) => run.planChecks.at(-1)?.plan;

/** A plan change is written and checked on the live plan, and goes to the decision record. */
function expectPlanChangeChecked(run: ImplementRun): void {
  expect(run.planChecks.length).toBeGreaterThan(0);
  expect(run.out?.judgments.some((j) => j.kind === "plan change")).toBe(true);
}

describe("a skip whose edits other units need", () => {
  test("refuses a continue for a direct dependent and takes the ways of the second answer", async () => {
    const run = await runImplement({
      rules: [
        ...dead("impl C-3"),
        {
          on: /^consult B-1$/,
          reply: (c) => ({ ...consultAnswer(c, { choice: "continue" }), dependents: [] }),
        },
        {
          on: /^consult /,
          reply: (c) =>
            withWays(c, { choice: "skip" }, (deps) =>
              c.label.endsWith(" again")
                ? deps.map((d) => ({
                    unit: d.unit,
                    way: ["C-4", "M-0"].includes(d.unit)
                      ? "skip"
                      : d.unit === "B-1"
                        ? "defer"
                        : "continue",
                    missing: "the edits of C-3 in mods/c3",
                    instead: "the helper of C-2",
                  }))
                : [{ unit: "C-4", way: "continue", missing: "m", instead: "i" }],
            ),
        },
      ],
    });
    expectEveryImplementCheck(run);
    const all = labels(run);
    const again = promptOf(run, "consult C-3 again");
    expect(again).toMatch(/continue is refused for C-4, whose needs name the skipped unit/);
    expect(again).toMatch(/no way is given for M-0, B-1/);
    expect(
      ["C-4", "M-0", "B-1", "B-2", "B-3", "B-4", "A-2", "A-3", "A-4"].map((u) => way(run, u)),
    ).toEqual([
      "skip",
      "skip",
      "defer",
      ...["B-2", "B-3", "B-4", "A-2", "A-3", "A-4"].map(() => "continue"),
    ]);
    // B-1, deferred with no unit to go behind, goes to the decision agent when its lane reaches it
    const cb = callOf(run, "consult B-1");
    expect(cb?.prompt).toMatch(
      /B-1 was deferred after the skip of C-3 with no unit to go behind, and its lane has reached it/,
    );
    expect(cb?.opts.schema?.properties?.["choice"]?.enum).toContain("continue");
    expect(all.indexOf("impl B-1")).toBeGreaterThan(all.indexOf("consult B-1"));
    expect(promptOf(run, "impl B-1")).toContain(`${run.dir}/rescued/B-1-notice.md`);
    expect(all.filter((x) => /^impl (C-4|M-0)( |$)/.test(x))).toEqual([]);
    expect(all).toEqual(expect.arrayContaining(["impl B-2", "commit A-4"]));
    // the dependent that continues reads a notice of what is missing, written before it starts
    const notice = `${run.dir}/rescued/B-2-notice.md`;
    const written = stepJson(callOf(run, "notice B-2"));
    expect(written.file).toBe(notice);
    expect(written.text).toMatch(/Where they are saved: \/tmp\/x\.patch/);
    expect(written.text).toMatch(/How to go on: the helper of C-2/);
    expect(all.indexOf("notice B-2")).toBeLessThan(all.indexOf("impl B-2"));
    expect(promptOf(run, "impl B-2")).toContain(notice);
    expect(promptOf(run, "impl C-1")).not.toContain("notice.md");
    expect(
      run.ledgerInputs.some((x) =>
        x.input.entry.decision?.startsWith(
          "skip: r; the dependents: C-4: skip, M-0: skip, B-1: defer, B-2: continue (missing: the edits of C-3 in mods/c3; instead: the helper of C-2)",
        ),
      ),
    ).toBe(true);
    expect(
      run.out?.recovery.some(
        (r) => r.event === "a skip whose edits another unit needs" && r.unit === "C-3",
      ),
    ).toBe(true);
  });

  test("whose deferred unit has no place and gets a stop is not started by a last chance", async () => {
    const run = await runImplement({
      rules: [
        ...dead("impl C-3"),
        { on: /^consult B-1$/, reply: (c) => consultAnswer(c, { choice: "stop" }) },
        {
          on: /^consult /,
          reply: (c) =>
            withWays(c, { choice: "skip" }, (deps) =>
              deps.map((d) => ({
                unit: d.unit,
                way:
                  d.unit === "B-1"
                    ? "defer"
                    : ["C-4", "M-0"].includes(d.unit)
                      ? "skip"
                      : "continue",
                missing: "m",
                instead: "i",
              })),
            ),
        },
        // a recovery role that finds the git state sound says that the work can go on
        {
          on: /^recover B-1 last-chance$/,
          reply: { ok: true, actions: [], consult: "", note: "" },
        },
      ],
    });
    expect(labels(run).filter((x) => x === "recover B-1 last-chance")).toEqual([]);
    expect(labels(run)).not.toContain("impl B-1");
    expect(run.out?.stoppedLanes.map((l) => l.unit)).toContain("B-1");
  });

  test("whose answers leave dependents without a way defers them by the script", async () => {
    const run = await runImplement({
      rules: [
        ...dead("impl C-3"),
        {
          on: /^consult /,
          reply: (c) =>
            withWays(c, { choice: "skip" }, () =>
              c.label.endsWith(" again")
                ? [{ unit: "C-4", way: "continue", missing: "m", instead: "i" }]
                : [],
            ),
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).toContain("consult C-3 again");
    expect(C3DEPS.map((u) => way(run, u))).toEqual(C3DEPS.map(() => "defer:script"));
    expect(labels(run).filter((x) => /^impl (C-4|B-[1-4]|A-[234])/.test(x))).toEqual([]);
  });

  test("refuses a continue for a dependent that needs a unit skipped in the same answer", async () => {
    const run = await runImplement({
      rules: [
        ...dead("impl C-3"),
        {
          on: /^consult /,
          reply: (c) =>
            withWays(c, { choice: "skip" }, (deps) =>
              deps.map((d) => ({
                unit: d.unit,
                way: ["C-4", "M-0"].includes(d.unit) ? "skip" : "continue",
                missing: "m",
                instead: "i",
                after: "",
              })),
            ),
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult C-3 again")).toMatch(
      /continue is refused for B-1, whose needs name the skipped unit or a unit skipped in this answer/,
    );
    expect([way(run, "B-1"), way(run, "B-2")]).toEqual(["defer:script", "continue"]);
    expect(labels(run)).not.toContain("impl B-1");
  });
});

describe("a deferral", () => {
  test("behind a later unit moves the unit to the PR of that unit", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [...dead("impl P-2", 1), consult("P-2", { choice: "defer", after: "P-3" })],
    });
    expectEveryImplementCheck(run);
    expectPlanChangeChecked(run);
    expect(lastPlan(run)?.prs.map((p) => p.units.join())).toEqual([
      "P-1",
      "P-3,P-2,P-4,Q-1,Q-2",
      "R-1,R-2",
    ]);
    expect(nth(run, "impl P-2", 1)).toBeGreaterThan(labels(run).indexOf("record P-3"));
    expect(promptOf(run, "integrate PR1")).not.toContain('"P-2"');
    expect(promptOf(run, "integrate PR2")).toContain('"P-2"');
    expect(changes(run)).toContain("P-2 goes behind P-3; P-2 moves from PR1 to PR2");
    expect(run.out?.planWarnings.map((w) => w.warning)).toContain(
      "R-1 (lane W3) needs P-4 of lane W1: the lane is rebased onto its commit",
    );
    expect(
      run.ledgerInputs.some((x) =>
        x.input.entry.decision?.startsWith(
          "P-2 goes behind P-3; P-2 moves from PR1 to PR2; warnings of the check: R-1 (lane W3) needs P-4",
        ),
      ),
    ).toBe(true);
  });

  test("that the check of the live plan refuses is returned to the decision agent", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [
        ...dead("impl P-2", 1),
        { on: /^consult P-2 again$/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
        consult("P-2", { choice: "defer", after: "R-2" }),
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult P-2 again")).toMatch(
      /the check of the live plan refused it: P-2 \(lane W1\) waits for R-2 of lane W3, which starts after it/,
    );
    expect(lastPlan(run)).toBeFalsy();
    expect(run.out?.planChanges).toEqual([]);
    expect(run.out?.skippedByDecision.some((c) => c.unit === "P-2")).toBe(true);
  });

  test("of the dependents of a skip places each behind the unit it names", async () => {
    const run = await runImplement({
      table: planTable(["P-2"]),
      rules: [
        ...dead("impl P-2", 1),
        {
          on: /^consult /,
          reply: (c) =>
            withWays(c, { choice: "skip" }, (deps) =>
              deps.map((d) => ({
                unit: d.unit,
                way: "defer",
                missing: "the edits of P-2",
                instead: "the helper of P-1",
                after: "P-4",
              })),
            ),
        },
      ],
    });
    expectEveryImplementCheck(run);
    expectPlanChangeChecked(run);
    const all = labels(run);
    expect(way(run, "P-3")).toBe("defer");
    expect(run.out?.cascade.some((c) => c.unit === "P-3" && c.after === "P-4" && c.notice)).toBe(
      true,
    );
    expect(all.indexOf("impl P-3")).toBeGreaterThan(all.indexOf("record P-4"));
    expect(all.indexOf("notice P-3")).toBeLessThan(all.indexOf("impl P-3"));
    expect(
      lastPlan(run)
        ?.units.map((u) => u.id)
        .join(),
    ).toBe("P-1,P-2,P-4,P-3,Q-1,Q-2,R-1,R-2");
  });
});

describe("a move", () => {
  test("into another lane runs the unit in that lane and its PR", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [...dead("impl P-2", 1), consult("P-2", { choice: "move", lane: "W3", pr: "PR3" })],
    });
    expectEveryImplementCheck(run);
    expectPlanChangeChecked(run);
    expect(prOf(run, "PR3")).toBe("R-1,R-2,P-2");
    expect(lastPlan(run)?.units.find((u) => u.id === "P-2")?.lane).toBe("W3");
    expect(run.calls.filter((c) => c.label === "impl P-2").at(-1)?.prompt).toContain("/wt/W3 ");
    expect(promptOf(run, "integrate PR3")).toContain('"P-2"');
  });

  test("into a lane that has ended is refused", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: ({ calls, until }) => [
        {
          // P-2 fails once W2 is in its end clean, which waits for the second consultation of P-2
          on: /^impl P-2$/,
          nth: 1,
          reply: async () => {
            await until(() => calls.some((c) => c.label === "clean W2 end"));
            return null;
          },
        },
        { on: /^impl P-2 retry$/, nth: 1, reply: null },
        {
          on: /^clean W2 end$/,
          reply: async () => {
            await until(() => calls.some((c) => c.label === "consult P-2 again"));
            return {
              ok: true,
              stop: false,
              message: "",
              freeBefore: 1,
              freeAfter: 1,
              removedBytes: 0,
              removed: [],
              kept: [],
              errors: [],
            };
          },
        },
        { on: /^consult P-2 again$/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
        consult("P-2", { choice: "move", lane: "W2", pr: "PR2" }),
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult P-2 again")).toMatch(
      /Your answer was refused: the lane W2 has ended/,
    );
    expect(run.planChecks).toEqual([]);
    expect(run.out?.skippedByDecision.some((c) => c.unit === "P-2")).toBe(true);
    expect(run.out?.stoppedLanes).toEqual([]);
  });
});

test("a split builds the two parts in place of the unit and reports the design change", async () => {
  const run = await runImplement({
    table: planTable(),
    rules: [
      ...dead("impl P-2", 1),
      consult("P-2", {
        choice: "split",
        designChange: "A: the specification of P-2 comes in two parts",
        parts: [
          { title: "refactor(node): P-2 one", files: ["mods/P-2/src/a.rs"], needs: [] },
          { title: "refactor(node): P-2 two", files: ["mods/P-2/src/b.rs"], needs: ["P-2-1"] },
        ],
      }),
    ],
  });
  expectEveryImplementCheck(run);
  expectPlanChangeChecked(run);
  const all = labels(run);
  expect(prOf(run, "PR1")).toBe("P-1,P-2-1,P-2-2");
  expect(
    lastPlan(run)
      ?.units.find((u) => u.id === "P-2-2")
      ?.needs.join(),
  ).toBe("P-2-1");
  expect(all).toEqual(
    expect.arrayContaining(["impl P-2-1", "impl P-2-2", "record P-2-1", "record P-2-2"]),
  );
  expect(promptOf(run, "integrate PR1")).toContain('"P-2-2"');
  expect(all.indexOf("recover P-2 design-change")).toBeGreaterThan(all.indexOf("consult P-2"));
  expect(promptOf(run, "recover P-2 design-change")).toMatch(
    /changed a design: A: the specification of P-2 comes in two parts/,
  );
  expect(
    run.out?.reportAfterwards.some(
      (x) => x.kind === "consultation" && x.reportAfterwards.includes("design change"),
    ),
  ).toBe(true);
});

describe("a rewind", () => {
  test("does the range again from the unit before it", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [...dead("impl Q-2", 1), consult("Q-2", { choice: "rewind", target: "Q-1" })],
    });
    expectEveryImplementCheck(run);
    const again = nth(run, "impl Q-1", 1);
    expect(again).toBeGreaterThan(labels(run).indexOf("recover Q-2 rewind"));
    expect(run.calls[again]?.prompt).toContain("This unit is done again after a rewind: r.");
    expect(run.calls[nth(run, "impl Q-1", 0)]?.prompt).not.toContain("after a rewind");
    expect(changes(run)).toMatch(/back to Q-1: Q-1, Q-2 are done again from (sha-P-|m0)/);
    expect(labels(run)).toContain("record Q-2");
    expect(run.out?.stoppedLanes).toEqual([]);
    // the history check of the second Q-1 no longer names the commit of the first
    expect(run.calls[nth(run, "history Q-1", 1)]?.prompt).not.toMatch(/msg Q-1/);
  });

  test("of a range that units of other lanes need is refused", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [
        ...dead("impl P-3", 1),
        { on: /^consult P-3 again$/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
        consult("P-3", { choice: "rewind", target: "P-1" }),
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult P-3 again")).toMatch(
      /units of other lanes depend on the range P-1, P-2, P-3, P-4: R-1, R-2/,
    );
    expect(labels(run).filter((x) => x.endsWith(" rewind"))).toEqual([]);
    expect(nth(run, "impl P-1", 1)).toBe(-1);
  });

  test("of one range a third time is refused and stops the lane", async () => {
    const run = await runImplement({
      table: planTable(),
      rules: [...dead("impl Q-2"), consult("Q-2", { choice: "rewind", target: "Q-1" })],
    });
    expectEveryImplementCheck(run, { except: ["noRefusedRewind"] });
    expect(labels(run).filter((x) => x === "recover Q-2 rewind")).toHaveLength(2);
    expect(run.out?.refusedRewinds?.map((r) => r.range.join())).toEqual(["Q-1,Q-2"]);
    expect(
      run.out?.stoppedLanes.some(
        (x) => x.lane === "W2" && /was rewound twice already/.test(x.reason),
      ),
    ).toBe(true);
    expect(labels(run)).toContain("impl R-1");
  });
});

test("the earlier decisions and the accepted departures reach a prompt sorted", async () => {
  const questions = ["zeta?", "alpha?", "mid?"];
  const run = await runImplement({
    rules: [
      {
        on: /^impl A-1$/,
        nth: [1, 2, 3],
        reply: () => asking(questions.shift() ?? "", `p${questions.length}.rs`),
      },
      {
        on: /^impl (A-1|C-1)$/,
        reply: (c) =>
          built({
            designDeviations: [
              {
                what: `a departure of ${c.label.slice(5)}`,
                section: "4",
                reason: "simpler",
                evidence: "test t1",
              },
            ],
          }),
      },
      { on: /^decide /, reply: { ...DECIDED, questionKind: "approval", approval: "yes" } },
    ],
  });
  expectEveryImplementCheck(run);
  const earlier = '[{"question":"alpha?","decision":"d"},{"question":"zeta?","decision":"d"}]';
  expect(run.calls.some((c) => c.label === "decide A-1 0" && c.prompt.includes(earlier))).toBe(
    true,
  );
  expect(
    run.calls.some(
      (c) =>
        c.prompt.includes('accepted (never ask to undo them): [{"unit":"A-1"') &&
        c.prompt.includes('{"unit":"C-1"'),
    ),
  ).toBe(true);
});

test("a PR of an earlier run is taken as built and the PR above it goes on from its branch", async () => {
  const done = (id: string) => ({ lane: "W1", sha: `sha-${id}`, subject: `msg ${id}`, extra: "" });
  const run = await runImplement({
    table: planTable(),
    args: {
      done: { "P-1": done("P-1"), "P-2": done("P-2") },
      donePrs: {
        PR1: {
          commits: [
            { unit: "P-1", sha: "sha-P-1", message: "m" },
            { unit: "P-2", sha: "sha-P-2", message: "m" },
          ],
        },
      },
    },
  });
  expectEveryImplementCheck(run);
  const ls = labels(run);
  expect(ls).not.toContain("integrate PR1");
  expect(ls).toContain("integrate PR2");
  expect(ls.some((l) => l.startsWith("impl P-1"))).toBe(false);
  expect(promptOf(run, "integrate PR2")).toContain("feature/m-1");
  expect(run.out?.prs.find((p) => p.pr === "PR1")?.integrated).toBe(true);
});

describe("a plan change that a decision answer asks for", () => {
  const asksForRebase = (): Rule[] => [
    {
      on: /^impl P-3$/,
      nth: 1,
      reply: () => asking("Is Q-2 under P-3? The lane lacks it.", "mods/P-3/src/lib.rs"),
    },
    {
      on: /^decide P-3 0$/,
      reply: {
        ...DECIDED,
        questionKind: "approval",
        approval: "yes",
        decision: "P-3 needs Q-2: the lane is rebased onto it",
        planChange: "P-3 needs Q-2: rebase the lane W1 onto Q-2",
      },
    },
    consult("P-3", { choice: "need", addNeeds: ["Q-2"] }),
  ];

  test("goes to a consultation, puts the unit under what it needs, rebases and starts it again", async () => {
    const run = await runImplement({ table: afterTable(), rules: asksForRebase() });
    expectEveryImplementCheck(run);
    expectPlanChangeChecked(run);
    const all = labels(run);
    const unitP3 = lastPlan(run)?.units.find((u) => u.id === "P-3");
    expect(unitP3?.needs).toEqual(["P-1", "Q-2"]);
    expect(unitP3?.after ?? []).toEqual([]);
    expect(all.filter((l) => l === "impl P-3")).toHaveLength(2);
    const at = (l: string) => all.indexOf(l);
    expect(at("consult P-3")).toBeGreaterThan(at("decide P-3 0"));
    expect(at("integrate P-3 rebase")).toBeGreaterThan(at("consult P-3"));
    expect(at("restore P-3")).toBeGreaterThan(at("integrate P-3 rebase"));
    expect(all.lastIndexOf("impl P-3")).toBeGreaterThan(at("restore P-3"));
    expect(at("commit P-3")).toBeGreaterThan(all.lastIndexOf("impl P-3"));
    expect(changes(run)).toMatch(/P-3 needs Q-2/);
  });

  test("names the edits that did not come back to the implementer", async () => {
    const run = await runImplement({
      table: afterTable(),
      rules: [
        ...asksForRebase(),
        { on: /^restore P-3$/, reply: { ok: false, note: "", detail: ["mods/P-3/src/lib.rs"] } },
      ],
    });
    expectEveryImplementCheck(run);
    const again = run.calls.filter((c) => c.label === "impl P-3").at(-1);
    expect(again?.prompt).toContain("did not come back cleanly: mods/P-3/src/lib.rs");
    expect(labels(run)).toContain("commit P-3");
  });

  test("is refused for an unknown unit, a unit it already needs and a dependent", async () => {
    for (const [addNeeds, problem] of [
      [["Z-9"], /not in the plan/],
      [["P-1"], /needs P-1 already/],
      [[], /addNeeds is empty/],
    ] as const) {
      const run = await runImplement({
        table: afterTable(),
        rules: [
          ...asksForRebase().slice(0, 2),
          consult("P-3", { choice: "need", addNeeds: [...addNeeds] }),
          { on: /^consult P-3 again$/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
        ],
      });
      expectEveryImplementCheck(run);
      expect(promptOf(run, "consult P-3 again")).toMatch(problem);
      expect(lastPlan(run)?.units.find((u) => u.id === "P-3")?.needs ?? ["P-1"]).toEqual(["P-1"]);
    }
  });

  test("is not asked for when the decision answer has no plan change", async () => {
    const run = await runImplement({
      table: afterTable(),
      rules: [
        {
          on: /^impl P-3$/,
          nth: 1,
          reply: () => asking("Which name?", "mods/P-3/src/lib.rs"),
        },
        { on: /^decide P-3 0$/, reply: { ...DECIDED, planChange: "" } },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).some((l) => l.startsWith("consult P-3"))).toBe(false);
    expect(labels(run).filter((l) => l === "impl P-3")).toHaveLength(2);
  });
});
