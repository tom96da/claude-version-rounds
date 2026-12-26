// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, describe, expect, test } from "bun:test";

import { mostAtOnce } from "../support/checks.ts";
import type { Reply, Rule } from "../support/runtime.ts";
import { cleanupCommands, expectEveryImplementCheck } from "./checks.ts";
import {
  asking,
  built,
  C3DEPS,
  callOf,
  dead,
  isExec,
  labels,
  promptOf,
  reviewed,
  unitJson,
  way,
} from "./facts.ts";
import { DECIDED, PARENT0, consultAnswer, removeTemps, runImplement } from "./support.ts";
import { batchTable } from "./tables.ts";

afterAll(removeTemps);

const failed = (run: Awaited<ReturnType<typeof runImplement>>) =>
  run.out?.failedUnits.map((f) => f.unit) ?? [];
const blocked = (run: Awaited<ReturnType<typeof runImplement>>) =>
  run.out?.blockedUnits.map((b) => b.unit) ?? [];
const noChange = (report: string, reason = "r"): Reply =>
  built({ report, changedPaths: [], noChange: true, noChangeReason: reason });

test("a run without findings removes every lane and fixes nothing", async () => {
  const run = await runImplement();
  expectEveryImplementCheck(run);
  expect(labels(run).filter((l) => l.startsWith("fix "))).toEqual([]);
  const cmds = cleanupCommands(run);
  // the last cleanup leaves the backups (references under refs/rounds/) where they are
  const last = run.calls.filter((c) => c.label === "cleanup remove").at(-1);
  expect(last?.prompt).toContain("refs/rounds/");
  // every lane ended well, so the backup of each is deleted and no rewind is named
  for (const lane of ["WD", "WC", "WB", "WA"])
    expect(last?.prompt).toContain(
      `git update-ref -d refs/rounds/${run.args.version}/backup/${lane}`,
    );
  expect(last?.prompt).not.toContain("/rewind/");
  for (const lane of ["WD", "WC", "WB", "WA", "WE"])
    expect(cmds).toContain(`git worktree remove --force ${run.runDir}/wt/${lane}`);
});

describe("an implementer that asks past maxAskRounds", () => {
  const rules = (choice: string) => {
    let n = 0;
    return [
      {
        on: /^impl A-1$/,
        reply: () =>
          built({
            report: "r",
            changedPaths: [`a${n + 1}.rs`],
            questions: [{ question: `q ${++n}`, context: "c" }],
          }),
      },
      {
        on: /^consult /,
        reply: (c: Parameters<typeof consultAnswer>[0]) =>
          consultAnswer(c, { choice, leaveOut: choice === "partial" ? "a.rs" : "" }),
      },
    ];
  };

  test("keeps its edits when the decision agent continues", async () => {
    const run = await runImplement({ args: { maxAskRounds: 4 }, rules: rules("continue") });
    expectEveryImplementCheck(run);
    expect(failed(run)).not.toContain("A-1");
    expect(labels(run).some((l) => l.startsWith("consult "))).toBe(true);
    expect(run.out?.failures.some((f) => f.stage === "A-1")).toBe(true);
  });

  test("leaves a part out when the decision agent says partial", async () => {
    const run = await runImplement({ args: { maxAskRounds: 4 }, rules: rules("partial") });
    expectEveryImplementCheck(run);
    expect(failed(run)).not.toContain("A-1");
    expect(run.out?.leftOutParts).toHaveLength(1);
  });
});

describe("an implementer that stops without building", () => {
  const consultWith = (choice: string): Rule => ({
    on: /^consult A-1/,
    reply: (c) => consultAnswer(c, { choice }),
  });

  test("goes to the decision agent after three asks that change nothing, and commits nothing", async () => {
    const run = await runImplement({
      rules: [{ on: /^impl A-1$/, reply: () => asking("Is F-4 under C-2?") }, consultWith("skip")],
    });
    expectEveryImplementCheck(run);
    const ls = labels(run);
    expect(ls.filter((l) => l === "impl A-1")).toHaveLength(3);
    expect(ls).toContain("consult A-1");
    expect(ls).not.toContain("commit A-1");
    expect(failed(run)).toContain("A-1");
  });

  test("is not stopped while each ask brings a new change", async () => {
    let n = 0;
    const run = await runImplement({
      rules: [
        { on: /^impl A-1$/, nth: [1, 2, 3, 4, 5], reply: () => asking(`q${++n}?`, `a${n}.rs`) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l === "impl A-1")).toHaveLength(6);
    expect(labels(run).some((l) => l.startsWith("consult A-1"))).toBe(false);
  });

  test("takes continue away from the choices after two continues", async () => {
    const run = await runImplement({
      rules: [
        { on: /^impl A-1$/, reply: () => asking("Is F-4 under C-2?") },
        {
          on: /^consult A-1/,
          reply: (c) =>
            consultAnswer(c, {
              choice: c.opts.schema?.properties?.["choice"]?.enum?.includes("continue")
                ? "continue"
                : "stop",
            }),
        },
      ],
    });
    expectEveryImplementCheck(run);
    const consults = run.calls.filter((c) => c.label.startsWith("consult A-1"));
    expect(consults).toHaveLength(3);
    expect(consults[2]?.opts.schema?.properties?.["choice"]?.enum).not.toContain("continue");
    expect(labels(run)).not.toContain("commit A-1");
  });

  test("with blocked goes to the decision agent and is not committed", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1$/,
          reply: () => built({ changedPaths: [], blocked: "the lane lacks the commits of F-4" }),
        },
        consultWith("skip"),
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult A-1")).toContain("is blocked: the lane lacks the commits of F-4");
    expect(labels(run)).not.toContain("commit A-1");
  });

  test("with no changed path, no question and no claim is not committed", async () => {
    const run = await runImplement({
      rules: [
        { on: /^impl A-1$/, reply: () => built({ report: "not built", changedPaths: [] }) },
        consultWith("skip"),
      ],
    });
    expectEveryImplementCheck(run);
    expect(promptOf(run, "consult A-1")).toContain("the unit is not built (its report: not built)");
    expect(labels(run)).not.toContain("commit A-1");
  });

  test("with an empty last report is not committed after a continue at the limit", async () => {
    const run = await runImplement({
      args: { maxAskRounds: 1 },
      rules: [
        {
          on: /^impl A-1$/,
          nth: [1, 2],
          reply: (c) => asking(`q ${c.label}?`, c.label.endsWith("A-1") ? "a1.rs" : undefined),
        },
        {
          on: /^impl A-1$/,
          nth: 3,
          reply: () => built({ changedPaths: [], questions: [{ question: "q?", context: "c" }] }),
        },
        { on: /^consult A-1/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).not.toContain("commit A-1");
  });
});

describe("an implementer that gives no answer twice", () => {
  test("stops only its lane when the decision agent says stop", async () => {
    const run = await runImplement({
      rules: [
        ...dead("impl C-3"),
        { on: /^consult /, reply: (c) => consultAnswer(c, { choice: "stop" }) },
      ],
    });
    expectEveryImplementCheck(run);
    expect(blocked(run)).toContain("A-1");
    expect(run.out?.stoppedLanes.some((x) => x.lane === "WC")).toBe(true);
    expect(blocked(run).filter((b) => b.startsWith("E-"))).toEqual([]);
    // the backup of the stopped lane stays, the others are deleted
    const last = run.calls.filter((c) => c.label === "cleanup remove").at(-1)?.prompt ?? "";
    const gone = (lane: string) =>
      last.includes(`git update-ref -d refs/rounds/${run.args.version}/backup/${lane}"`);
    expect(gone("WC")).toBe(false);
    expect(gone("WA")).toBe(true);
  });

  test("goes to the decision agent after one retry", async () => {
    const run = await runImplement({ rules: dead("impl A-1") });
    expectEveryImplementCheck(run);
    const all = labels(run);
    expect(all.indexOf("impl A-1 retry")).toBeGreaterThan(all.indexOf("impl A-1"));
    expect(all.indexOf("consult A-1")).toBeGreaterThan(all.indexOf("impl A-1 retry"));
    expect(
      run.out?.consultations.some(
        (c) => c.unit === "A-1" && /no answer after one retry/.test(c.what),
      ),
    ).toBe(true);
  });

  test("skips its dependents and lets its lane go on when the decision agent skips it", async () => {
    const run = await runImplement({ rules: dead("impl C-3") });
    expectEveryImplementCheck(run);
    expect(C3DEPS.map((u) => way(run, u))).toEqual(C3DEPS.map(() => "skip"));
    expect(run.out?.cascade).toHaveLength(C3DEPS.length);
    expect(labels(run).filter((x) => /^impl (C-4|B-[1-4]|A-[234])/.test(x))).toEqual([]);
    expect(blocked(run)).not.toContain("A-1");
    expect(run.out?.stoppedLanes).toEqual([]);
    expect(labels(run).some((l) => l.startsWith("discard "))).toBe(true);
    expect(run.out?.skippedByDecision).toHaveLength(1);
    expect(run.out?.judgments.some((j) => j.kind === "consultation")).toBe(true);
  });
});

test("an implementer that answers on its retry builds the unit", async () => {
  const run = await runImplement({ rules: [{ on: /^impl A-1$/, reply: null }] });
  expectEveryImplementCheck(run);
  expect(labels(run)).toContain("impl A-1 retry");
  expect(labels(run)).not.toContain("consult A-1");
  expect(failed(run)).not.toContain("A-1");
  expect(labels(run)).toContain("commit A-1");
});

test("an implementer without a limit on asking is restarted after every answer", async () => {
  let n = 0;
  const run = await runImplement({
    rules: [
      {
        on: /^impl A-1$/,
        nth: [1, 2, 3, 4, 5, 6],
        reply: () => asking(`Question ${++n} of A-1?`, `a${n}.rs`),
      },
    ],
  });
  expectEveryImplementCheck(run);
  expect(labels(run).filter((x) => x === "impl A-1")).toHaveLength(7);
  expect(labels(run)).toContain("record A-1");
  expect(failed(run)).not.toContain("A-1");
});

describe("a no-change claim", () => {
  test("that the audit confirms needs no commit", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1$/,
          nth: 1,
          reply: noChange("not reproduced", "test passes before the fix"),
        },
        {
          on: /^audit /,
          reply: {
            confirmed: true,
            summary: "audit summary",
            evidence: "e",
            change: "add request_animation_frame",
            resultFile: "f",
          },
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((x) => x === "impl A-1")).toHaveLength(1);
  });

  test("has its audit counted against maxExec", async () => {
    const run = await runImplement({
      args: { maxExec: 1 },
      // a long audit, so that the other lanes would start their work beside it
      delay: (c) => (c.label.startsWith("audit ") ? 60 : 1),
      rules: [{ on: /^impl A-1$/, nth: 1, reply: noChange("not reproduced") }],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).some((l) => l.startsWith("audit "))).toBe(true);
    expect(mostAtOnce(run.calls, isExec)).toBe(1);
  });

  test("that the audit denies is built after all", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1$/,
          nth: 1,
          reply: noChange("not reproduced", "test passes before the fix"),
        },
      ],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((x) => x === "impl A-1")).toHaveLength(2);
  });

  test("made again and again ends in a consultation", async () => {
    const run = await runImplement({
      args: { maxAskRounds: 4 },
      rules: [{ on: /^impl A-1$/, reply: noChange("not reproduced") }],
    });
    expectEveryImplementCheck(run);
    expect(labels(run).filter((l) => l.startsWith("audit ")).length).toBeLessThanOrEqual(5);
    expect(labels(run).some((l) => l.startsWith("consult "))).toBe(true);
  });
});

test("a claim the reviewer could not measure is decided", async () => {
  const run = await runImplement({
    rules: [
      {
        on: /^review D-1 sonnet 1$/,
        reply: { ...reviewed(), unmeasured: ["the reference does X"] },
      },
      { on: /^decide/, reply: { ...DECIDED, codeChange: "change the code" } },
    ],
  });
  expectEveryImplementCheck(run);
  expect(labels(run).some((l) => l.startsWith("decide D-1"))).toBe(true);
});

describe("a batch of units that one implementer builds in a row", () => {
  const batchRun = (rules: Rule[] = []) => runImplement({ table: batchTable(), rules });

  test("is built by one implementer, reviewed once, and each unit gets its own record", async () => {
    const run = await batchRun();
    expectEveryImplementCheck(run);
    const all = labels(run);
    // one implementer, one review, one check of the commits, and the next unit after them
    expect(all.filter((l) => /^impl L-[123]$/.test(l))).toEqual(["impl L-1"]);
    expect(all.filter((l) => /^review L-[123] /.test(l))).toHaveLength(1);
    expect(all).toContain("batch L-1");
    expect(all.indexOf("impl L-4")).toBeGreaterThan(all.indexOf("batch L-1 record"));
    // the tool that checks the commits gets every unit of the batch with its files, in order
    const input = unitJson(callOf(run, "batch L-1")) as {
      batch: { unit: string; files: string[] }[];
    };
    expect(input.batch.map((b) => [b.unit, b.files])).toEqual([
      ["L-1", ["mods/c1/src/lib.rs"]],
      ["L-2", ["mods/c2/src/lib.rs"]],
      ["L-3", ["mods/c3/src/lib.rs"]],
    ]);
    // every unit is recorded with its own commit, which the PR then holds
    const pr = (run.out?.prs ?? [])[0] as { commits: { unit: string; sha: string }[] } | undefined;
    expect(pr?.commits.map((x) => [x.unit, x.sha])).toEqual([
      ["L-1", "sha-L-1"],
      ["L-2", "sha-L-2"],
      // the last one is the head that the PR stage points the branch at
      ["L-3", "sha-point"],
    ]);
    expect(run.out?.failedUnits).toEqual([]);
  });

  test("tells the implementer the units, in order, and the command that makes a commit", async () => {
    const run = await batchRun();
    const prompt = promptOf(run, "impl L-1");
    expect(prompt).toContain("a batch of 3 commits that you build one after the other");
    expect(prompt.indexOf('"unit":"L-1"')).toBeLessThan(prompt.indexOf('"unit":"L-2"'));
    expect(prompt).toMatch(/unit-commit\.mjs commit \S+ <<'UNIT_JSON'/);
    expect(prompt).toContain("Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>");
  });

  test("names the model of the trailer as the project file says, and as the plugin does for the rest", async () => {
    const run = await runImplement({
      table: batchTable(),
      project: { modelNames: { sonnet: "Claude Sonnet 6.0", opus: 7 } },
    });
    const prompt = promptOf(run, "impl L-1");
    expect(prompt).toContain("Co-Authored-By: Claude Sonnet 6.0 <noreply@anthropic.com>");
    expect(prompt).not.toContain("Sonnet 5.6");
  });

  test("goes to the decision agent, without a plan change among the choices, when the commits are not as planned", async () => {
    const run = await batchRun([
      {
        on: /^batch L-1$/,
        reply: { ok: false, errors: ["holds 2 commits, the batch has 3 units"] },
      },
    ]);
    const choices = callOf(run, "consult L-1")?.opts.schema?.properties?.["choice"]?.enum ?? [];
    expect(choices).toEqual(expect.arrayContaining(["skip", "rewind", "stop"]));
    for (const c of ["defer", "move", "split", "need"]) expect(choices).not.toContain(c);
    expect(promptOf(run, "consult L-1")).toContain("holds 2 commits, the batch has 3 units");
  });

  test("ends with the first unit when it fails, and the other units end with it", async () => {
    const run = await batchRun([
      ...dead("impl L-1"),
      { on: /^consult L-1/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
    ]);
    const ended = (id: string) =>
      [...(run.out?.failedUnits ?? []), ...(run.out?.blockedUnits ?? [])].some(
        (x) => x.unit === id,
      );
    expect(ended("L-1")).toBe(true);
    expect(labels(run).filter((l) => /^impl L-[23]$/.test(l))).toEqual([]);
  });
});

describe("the commit of a unit", () => {
  test("is made by the tool from the message and the reports of the implementer", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^impl A-1$/,
          reply: built({
            message: "feat(a): the first thing\n\n- one",
            changedPaths: ["p/a.rs"],
            outsideFiles: [{ path: "docs/n.md", reason: "the design asks for a note" }],
          }),
        },
      ],
    });
    expectEveryImplementCheck(run);
    const input = unitJson(callOf(run, "commit A-1")) as Record<string, unknown>;
    expect(input).toMatchObject({
      unit: "A-1",
      message: "feat(a): the first thing\n\n- one",
      changed: ["p/a.rs"],
      outside: ["docs/n.md"],
      trailers: ["Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>"],
    });
    expect(labels(run)).not.toContain("commit A-1 by agent");
    // the paths declared outside the files of the unit are reported as deviations
    expect(
      (run.out?.deviations as { unit: string; path: string }[] | undefined)?.some(
        (d) => d.unit === "A-1" && d.path === "docs/n.md",
      ),
    ).toBe(true);
  });

  test("goes to the committer, with the reason and the message, when the tool refuses", async () => {
    const run = await runImplement({
      rules: [
        {
          on: /^commit A-1$/,
          reply: { ok: false, errors: ["changed paths that nobody reported: x"] },
        },
      ],
    });
    expectEveryImplementCheck(run);
    const prompt = promptOf(run, "commit A-1 by agent");
    expect(prompt).toContain("could not make this one: changed paths that nobody reported: x");
    expect(prompt).toContain("The implementer wrote this message");
  });

  test("goes to the committer when the implementer wrote no message", async () => {
    const run = await runImplement({
      rules: [{ on: /^impl A-1$/, reply: built({ message: "" }) }],
    });
    expectEveryImplementCheck(run);
    expect(labels(run)).not.toContain("commit A-1");
    expect(promptOf(run, "commit A-1 by agent")).toContain("the implementer wrote no message");
  });
});

describe("a unit that resumes at a step", () => {
  const resumed = async (at: "review" | "checks" | "record") => {
    const run = await runImplement({
      args: { done: { "A-1": { lane: "WA", sha: "sha-A-1", subject: "msg A-1", extra: "", at } } },
    });
    return { run, ls: labels(run).filter((l) => l.includes("A-1")) };
  };

  test("at review goes on with the review and builds nothing", async () => {
    const { run, ls } = await resumed("review");
    expect(ls).toContain("resume A-1");
    expect(ls.some((l) => /^(impl|commit) A-1/.test(l))).toBe(false);
    expect(ls).toContain("record A-1");
    expect(ls.some((l) => /^(review|checks)/.test(l))).toBe(true);
    // the commit may have changed since the journal (a reword, a fold), so the record names the
    // parent of the head and not the sha that the input holds for the unit
    expect(unitJson(callOf(run, "record A-1")).parent).toBe(PARENT0);
  });

  test("at record only records", async () => {
    const { ls } = await resumed("record");
    expect(ls.some((l) => /^(impl|commit|review|checks) /.test(l))).toBe(false);
    expect(ls).toContain("record A-1");
  });

  test("at checks skips the review", async () => {
    const { ls } = await resumed("checks");
    expect(ls.some((l) => l.startsWith("review "))).toBe(false);
    expect(ls.some((l) => l.startsWith("checks") || l.startsWith("check"))).toBe(true);
  });

  const prose = {
    ok: true,
    sha: "HEAD is aaaa, which matches. The parent is bbbb.",
    note: "",
    detail: ["a.rs"],
  };
  const resumedWith = (rules: Rule[]) =>
    runImplement({
      args: {
        done: {
          "A-1": { lane: "WA", sha: "sha-A-1", subject: "msg A-1", extra: "", at: "review" },
        },
      },
      rules,
    });

  test("asks again when the parent comes as a sentence and not as a sha", async () => {
    const run = await resumedWith([
      { on: /^resume A-1$/, reply: prose },
      { on: /^resume A-1 again$/, reply: { ok: true, sha: PARENT0, note: "", detail: ["a.rs"] } },
    ]);
    const ls = labels(run);
    expect(ls).toContain("resume A-1 again");
    expect(ls).toContain("record A-1");
  });

  test("does not record a unit whose parent never comes as a sha", async () => {
    const run = await resumedWith([
      { on: /^resume A-1/, reply: prose },
      { on: /^consult A-1/, reply: (c) => consultAnswer(c, { choice: "skip" }) },
    ]);
    const ls = labels(run);
    expect(ls).toContain("resume A-1 again");
    expect(ls).not.toContain("record A-1");
  });
});
