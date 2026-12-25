// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import type { Rule } from "../support/runtime.ts";
import { cleanupCommands, expectEveryImplementCheck, stepJson } from "./checks.ts";
import { dead, expectRecoveredAfterTwoFailures, labels, reviewed } from "./facts.ts";
import { REPO, removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

const STEPS = JSON.parse(await Bun.file(`${REPO}/project.json`).text()).checkSteps as string[];
const summary = (line: (s: string) => string) => ({
  summary: `${STEPS.map(line).join("\n")}\nDONE`,
});
const benched = (run: Awaited<ReturnType<typeof runImplement>>) =>
  (run.out?.bench ?? [])
    .filter((b) => b.unit === "B-1")
    .map((b) => b.tag + (b.adopted === undefined ? "" : `:${b.adopted}`))
    .join();
const bench = (after: (label: string) => number): Rule => ({
  on: /^bench /,
  reply: (c) => ({
    ok: true,
    resultFile: "f",
    scenarios: [
      {
        name: "list-create",
        before: 10,
        after: after(c.label),
        beforeSpread: 0.1,
        afterSpread: 0.1,
      },
    ],
    note: "",
  }),
});

test("a dirty tip is settled before the unit is recorded", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^tip /,
        reply: (c) => ({
          ok: true,
          note: `tip-${c.label.slice(4)}`,
          detail: c.label.includes("again") ? [] : ["a.rs"],
        }),
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(labels(run).some((l) => /^tip \S+ again$/.test(l))).toBe(true);
});

describe("a speed finding", () => {
  const faster: Rule = {
    on: /^review B-1 sonnet 1$/,
    reply: reviewed({
      id: "F1",
      content: "a faster way",
      evidence: "e",
      commit: "x",
      score: 7,
      scoreReason: "r",
    }),
  };
  const speedFix: Rule = {
    on: /^fix /,
    reply: (c) => ({
      resolutions: [
        ...new Set([...c.prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1] ?? "")),
      ].map((id) => ({
        id,
        resolution: "fixed",
        productionChanged: true,
        speed: !id.endsWith("/undo"),
        evidence: "ok",
      })),
      changesByCommit: [{ commit: "x", paths: ["p"] }],
      outsideFiles: [],
      questions: [],
    }),
  };

  test("that the bench does not confirm is undone", async () => {
    const run = await runImplement({ rules: [faster, speedFix] });
    expectEveryImplementCheck(run);
    expect(benched(run)).toBe("pre,again1:false,again2");
  });

  test("that the bench confirms is adopted", async () => {
    const run = await runImplement({
      rules: [faster, speedFix, bench((l) => (l.includes("again") ? 9 : 10))],
    });
    expectEveryImplementCheck(run);
    expect(benched(run)).toBe("pre,again1:true");
  });
});

test("a PR whose integration fails is skipped and the next one integrates", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^integrate PR1$/,
        reply: { ok: false, branch: "b", commits: [], conflicts: ["x.rs"], note: "conflict" },
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(run.out?.prs.slice(0, 2).map((p) => p.integrated)).toEqual([false, true]);
});

test("a red test is left out and diagnosed", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^checks D-1-c/,
        reply: summary((s) => `step ${s} exit=${s === "6" ? 1 : 0} warnings=0 : c`),
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(run.out?.leftOutTests).toHaveLength(1);
  expect(run.out?.failures.some((f) => f.test === "t0")).toBe(true);
  expect(labels(run).some((l) => l.includes("advise D-1 checks diagnosis"))).toBe(true);
});

test("a lane with uncommitted changes is kept by the cleanup", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^cleanup evidence/,
        reply: (c) => ({
          lanes: (stepJson(c).lanes as string[]).map((name) => ({
            name,
            status: name === "WD" ? " M a.rs" : "",
            cherry: "- c1",
          })),
        }),
      },
    ],
  });
  expectEveryImplementCheck(run);
  const cmds = cleanupCommands(run);
  expect(cmds.filter((c) => c.endsWith("/wt/WD"))).toEqual([]);
  expect(run.out?.kept.some((k) => k.name === "WD")).toBe(true);
  expect(cmds.some((c) => c.endsWith("/wt/WC"))).toBe(true);
});

describe("the cleanup of a lane whose commits differ from the PR branch", () => {
  const evidence = (plus: { sha: string; unit: string }[]): Rule => ({
    on: /^cleanup evidence/,
    reply: (c) => ({
      lanes: (stepJson(c).lanes as string[]).map((name) => ({
        name,
        status: "",
        cherry: name === "WD" ? [...plus.map((x) => `+ ${x.sha}`), "- c2"].join("\n") : "- c1",
        plus: name === "WD" ? plus : [],
      })),
    }),
  });

  test("goes when every such commit is of a unit that a PR holds, as the fixes of the PR change the diff", async () => {
    const run = await runImplement({ rules: [evidence([{ sha: "c1", unit: "D-1" }])] });
    expectEveryImplementCheck(run);
    expect(cleanupCommands(run).some((c) => c.endsWith("/wt/WD"))).toBe(true);
    expect(run.out?.kept.some((k) => k.name === "WD")).toBe(false);
  });

  test("stays when one such commit has no unit", async () => {
    const run = await runImplement({
      rules: [
        evidence([
          { sha: "c1", unit: "D-1" },
          { sha: "c3", unit: "" },
        ]),
      ],
    });
    expectEveryImplementCheck(run);
    expect(cleanupCommands(run).some((c) => c.endsWith("/wt/WD"))).toBe(false);
    expect(run.out?.kept.some((k) => k.name === "WD")).toBe(true);
  });

  test("stays when one such commit is of a unit that no PR holds", async () => {
    const run = await runImplement({ rules: [evidence([{ sha: "c1", unit: "Z-9" }])] });
    expectEveryImplementCheck(run);
    expect(cleanupCommands(run).some((c) => c.endsWith("/wt/WD"))).toBe(false);
    expect(run.out?.kept.some((k) => k.name === "WD")).toBe(true);
  });
});

describe("a lane that a PR stage kept", () => {
  // the lane has uncommitted changes the first time it is looked at, and none after
  const evidence = (): Rule => {
    let seen = 0;
    return {
      on: /^cleanup evidence/,
      reply: (c) => {
        const lanes = stepJson(c).lanes as string[];
        const first = lanes.includes("WD") && ++seen === 1;
        return {
          lanes: lanes.map((name) => ({
            name,
            status: first && name === "WD" ? " M a.rs" : "",
            cherry: "- c1",
            plus: [],
          })),
        };
      },
    };
  };

  test("is looked at again by the last cleanup, and goes when it is clean then", async () => {
    const run = await runImplement({ rules: [evidence()] });
    expectEveryImplementCheck(run);
    expect(cleanupCommands(run).some((c) => c.endsWith("/wt/WD"))).toBe(true);
    expect(run.out?.kept.some((k) => k.name === "WD")).toBe(false);
  });
});

describe("a slower bench result", () => {
  test("before the change is measured and fixes nothing", async () => {
    const run = await runImplement({ rules: [bench((l) => (l.endsWith(" pre") ? 12 : 10))] });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l.startsWith("fix "))).toEqual([]);
  });

  test("every time is measured and fixes nothing", async () => {
    const run = await runImplement({ rules: [bench(() => 12)] });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l.startsWith("fix "))).toEqual([]);
  });
});

describe("the checks of a unit with unitCheckSteps in the project file", () => {
  const unitSteps = [STEPS[0] ?? "0", STEPS[1] ?? "1"];

  test("run those steps only, and the checks of a PR run all of them", async () => {
    const run = await runImplement({ project: { unitCheckSteps: unitSteps } });
    expectEveryImplementCheck(run);
    const prompts = run.calls.filter((c) => c.label.startsWith("checks "));
    const ofUnit = prompts.filter((c) => /^checks [A-G]-\d+-c\d+$/.test(c.label));
    const ofPr = prompts.filter((c) => /^checks PR\d+-c\d+$/.test(c.label));
    expect(ofUnit.length).toBeGreaterThan(0);
    expect(ofPr.length).toBeGreaterThan(0);
    for (const c of ofUnit) expect(stepJson(c).start).toContain(`ONLY="${unitSteps.join(" ")}"`);
    for (const c of ofPr) expect(stepJson(c).start).not.toContain("ONLY=");
  });

  test("count a step of the unit that the summary lacks as failed, and no other", async () => {
    const run = await runImplement({
      project: { unitCheckSteps: unitSteps },
      rules: [
        {
          on: /^checks D-1-c1$/,
          // the summary lacks the second step of the unit, and every step outside the unit
          reply: { summary: `step ${unitSteps[0]} exit=0 warnings=0 : c\nDONE` },
        },
      ],
    });
    const missing = run.calls.some((c) => /^diagnose D-1-c1$/.test(c.label));
    expect(missing).toBe(true);
    const prompt = String(run.calls.find((c) => c.label === "diagnose D-1-c1")?.prompt);
    expect(prompt).toContain(`"step":"${unitSteps[1]}"`);
    for (const other of STEPS.slice(2)) expect(prompt).not.toContain(`"step":"${other}"`);
  });
});

test("a step with warnings passes and is reported", async () => {
  const run = await runImplement({
    args: { hostFeatures: "other" },
    rules: [
      {
        on: /^checks final-c1$/,
        reply: summary(
          (s) => `step ${s} exit=${s === "9" ? 1 : 0} warnings=${s === "14" ? 3 : 0} : c`,
        ),
      },
      { on: /^checks final-c1-rerun$/, reply: { summary: "step 9 exit=0 warnings=2 : c\nDONE" } },
    ],
  });
  expectEveryImplementCheck(run, { except: ["noStepWarnings"] });
  expect(
    (run.out?.stepWarnings ?? [])
      .filter((w) => w.pr === "final")
      .map((w) => `${w.step}:${w.lines}`)
      .join(),
  ).toBe("14:3,9:2");
  expect(run.out?.final?.green).toBe(true);
  expect(labels(run).filter((l) => /^(diagnose|fix) /.test(l))).toEqual([]);
});

test("a bench that gives no answer twice brings the recovery role", async () => {
  const run = await runImplement({ rules: dead("bench B-1 pre") });
  expectEveryImplementCheck(run);
  expectRecoveredAfterTwoFailures(run, /^bench B-1 pre( retry)?$/);
});
