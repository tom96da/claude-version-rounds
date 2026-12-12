// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The one-lane scenarios run on a real git repository with its lane worktree in the run directory
// of the test, and head, commit, tip and the tool runners run git there.

import { afterAll, describe, expect, test } from "bun:test";
import path from "node:path";

import type { Reply, Rule } from "../support/runtime.ts";
import { expectEveryImplementCheck } from "./checks.ts";
import type { Options } from "./checks.ts";
import { built, firstOfEach, labels, promptOf, reviewed } from "./facts.ts";
import { consultAnswer, output, removeTemps, runImplement, sh, toolReply } from "./support.ts";
import type { ImplementContext, ImplementRun, ImplementScenario, Table } from "./support.ts";
import { batchTable, oneForkTable, oneLaneTable, twoForkTable } from "./tables.ts";

afterAll(removeTemps);

const ROOT = path.resolve(import.meta.dir, "../..");

/** The lane of a one-lane run: its worktree, its git commands and a directory outside the run. */
function laneOf(runDir: string, table: Table, prefix: string) {
  const wt = `${runDir}/wt/L`;
  const branch = `lane/${table.version}/L`;
  const git = (cmd: string, cwd = wt) => sh(cmd, cwd);
  return {
    root: runDir,
    wt,
    outside: `${prefix}outside`,
    git,
    /** The worktree of a unit: the child worktree of its branch, or the lane worktree. */
    wtFor: (id: string) => {
      const u = table.units.find((x) => x.id === id);
      return u?.branch ? `${wt}+${u.branch}` : wt;
    },
    ref: (b: string) => git(`git rev-parse --verify -q refs/heads/${b}`).catch(() => ""),
    anc: (a: string, b: string) =>
      git(`git merge-base --is-ancestor ${a} ${b}`).then(
        () => true,
        () => false,
      ),
    sha: (subject: string) => git(`git log --format=%H --grep='^${subject}$' -n1 ${branch}`),
  };
}
type Lane = ReturnType<typeof laneOf>;
const laneOfRun = (run: ImplementRun) =>
  laneOf(run.runDir, run.table, run.args.project.runDirPrefix);

/** How a scenario changes the commits of the lane. */
interface GitOptions {
  /** L-3 is committed from a truncated index that loses three files. */
  truncate?: boolean;
  /** One more commit lands at the tip of the lane after L-4. */
  addOn?: boolean;
  /** A stray commit lands on the lane after the clean of L-1. */
  stray?: boolean;
  /** The pass of the run, written into each commit; a second run writes 1. */
  pass?: () => number;
}

/** The replies that work on the lane's repository. */
function gitRules(ctx: ImplementContext, opts: GitOptions = {}): Rule[] {
  let addedOn = false;
  const lane = laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix);
  const { root, args } = { root: lane.root, args: ctx.args };
  const unitOf = (label: string) => ctx.table.units.find((u) => u.id === label.split(" ")[1]);
  return [
    {
      // the child worktree of a fork branch is a real worktree at the base the script names
      on: /^worktree L\+/,
      reply: async (c) => {
        const [, name, base] = /mkwt\.sh \S+ \S+ \S+ \S+ (\S+) (\S+)`/.exec(c.prompt) ?? [];
        await lane.git(
          `git worktree add -q -b lane/${ctx.table.version}/${name} ${root}/wt/${name} ${base}`,
        );
        await sh(
          `mkdir -p ${root}/target-${name}/debug && echo b > ${root}/target-${name}/debug/x`,
        );
        return { ok: true, note: "" };
      },
    },
    {
      // the integrator of a join cherry-picks the commits it is given, in order
      on: /^integrate \S+ join$/,
      reply: async (c) => {
        const picks = JSON.parse(
          /in the order of the units table: (\[.*?\])\./.exec(c.prompt)?.[1] ?? "[]",
        ) as Array<{
          unit: string;
          sha: string;
        }>;
        const commits = [];
        for (const p of picks) {
          await lane.git(`git cherry-pick ${p.sha}`);
          commits.push({ unit: p.unit, old: p.sha, new: await lane.git("git rev-parse HEAD") });
        }
        return { ok: true, commits, conflicts: [], unsolved: "", note: "" };
      },
    },
    {
      on: /^head /,
      reply: async (c) => {
        const head = await lane.git("git rev-parse HEAD", lane.wtFor(c.label.split(" ")[1] ?? ""));
        return { ok: true, sha: head, note: head };
      },
    },
    {
      // the implementer writes the files of the unit and the message, and the tool makes the commit
      on: /^impl \S+$/,
      when: (c) => !!unitOf(c.label),
      reply: async (c) => {
        const u = unitOf(c.label);
        if (!u) return null;
        const cwd = lane.wtFor(u.id);
        // a batch: this implementer makes each commit of it with the tool, as the prompt tells it
        const row = u.batch ? ctx.table.units.filter((v) => v.batch === u.batch) : [];
        if (row.length > 1 && row[0]?.id === u.id) {
          for (const m of row) {
            for (const f of m.files)
              await lane.git(`mkdir -p $(dirname ${f}) && echo '${m.id}' >> ${f}`, cwd);
            const input = {
              unit: m.id,
              parent: await lane.git("git rev-parse HEAD", cwd),
              message: `${m.title}\n\n- builds ${m.id}`,
              trailers: ["Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"],
              changed: m.files,
              outside: [],
            };
            const said = await output(
              `node ${ctx.args.toolsDir}/unit-commit.mjs commit ${lane.wt} <<'UNIT_JSON'\n${JSON.stringify(input)}\nUNIT_JSON`,
            );
            if (!JSON.parse(said.trim().split("\n").at(-1) ?? "{}").ok) throw new Error(said);
          }
          return built({ message: "", changedPaths: row.flatMap((m) => m.files) });
        }
        for (const f of u.files)
          await lane.git(
            `mkdir -p $(dirname ${f}) && echo '${u.id} ${opts.pass?.() ?? 0}' >> ${f}`,
            cwd,
          );
        // files that a truncated index would lose: an unreported change, which the tool refuses
        if (opts.truncate && u.id === "L-3")
          await lane.git("rm -f base.txt mods/c1/src/lib.rs mods/c2/src/lib.rs", cwd);
        return built({ message: u.title, changedPaths: u.files });
      },
    },
    {
      // the committer, for what the tool refuses
      on: /^commit \S+ by agent$/,
      when: (c) => !!unitOf(c.label),
      reply: async (c) => {
        const u = unitOf(c.label);
        if (!u) return null;
        const cwd = lane.wtFor(u.id);
        for (const f of u.files)
          await lane.git(
            `mkdir -p $(dirname ${f}) && echo '${u.id} ${opts.pass?.() ?? 0}' >> ${f}`,
            cwd,
          );
        await lane.git(`git add -A && git commit -qm '${u.title}'`, cwd);
        return {
          ok: true,
          sha: await lane.git("git rev-parse HEAD", cwd),
          message: u.title,
          headMoved: false,
          deviations: [],
          undeclared: [],
        };
      },
    },
    {
      // a unit that resumes reads the head, its parent and the paths of its commit
      on: /^resume /,
      reply: async (c) => {
        const cwd = lane.wtFor(c.label.split(" ")[1] ?? "");
        const files = await lane.git("git show --name-only --format= HEAD", cwd);
        return {
          ok: true,
          sha: await lane.git("git rev-parse HEAD^", cwd),
          note: "",
          detail: files.split("\n").filter(Boolean),
        };
      },
    },
    {
      on: /^tip /,
      reply: async (c) => ({
        ok: true,
        note: await lane.git("git log -1 --format=%H", lane.wtFor(c.label.split(" ")[1] ?? "")),
        detail: [],
      }),
    },
    {
      // the runners run their tools for real, on the repository of the lane
      on: /^(record|point|clean|history|guard|remap|strip|verify|settle|fixup|batch|commit(?! list)) /,
      // the fallback of a settle or a fixup is an agent that the scenario answers
      when: (c) => !/ by agent( retry)?$/.test(c.label),
      reply: async (c) => {
        // the tool, without the formatters that may come before it in the command
        const cmd = (/(?:\n|; )(node \S+\.mjs [\s\S]*)$/.exec(c.prompt)?.[1] ?? "")
          .replace(`"repo":"${args.root}"`, `"repo":"${lane.wt}"`)
          .replace(` guard ${args.root} <<`, ` guard ${lane.wt} <<`);
        // an add-on commit at the tip, which the record of L-4 then finds above the unit's commit
        if (opts.addOn && c.label === "record L-4" && !addedOn) {
          addedOn = true;
          const file = unitOf("x L-4")?.files[0] ?? "";
          await lane.git(
            `echo addon >> ${file} && git commit -qam 'test(host): an add-on at the tip'`,
            lane.wtFor("L-4"),
          );
        }
        const note = await output(cmd);
        if (opts.stray && c.label === "clean L-1")
          await lane.git(
            "echo s > stray.txt && git add stray.txt && git commit -qm 'chore: a stray commit'",
          );
        return toolReply(note);
      },
    },
  ];
}

/** Makes the repository of the lane, with one commit on main and the lane branch checked out. */
async function initLane(ctx: ImplementContext): Promise<void> {
  const lane = laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix);
  await sh(`mkdir -p ${lane.wt}`);
  await lane.git(
    `git init -q -b main && git config user.email m@x && git config user.name m && echo base > base.txt && git add . && git commit -qm base && git switch -qc lane/${ctx.table.version}/L`,
  );
}

/**
 * Runs a one-lane scenario on a real repository.
 *
 * @param rules - the replies of the scenario, before the replies on the repository
 * @param scenario - more of the scenario
 * @param git - how the scenario changes the commits
 * @returns the run and its lane
 */
async function runLane(
  rules: (ctx: ImplementContext, lane: Lane) => Rule[] = () => [],
  scenario: ImplementScenario = {},
  git: GitOptions = {},
): Promise<{ run: ImplementRun; lane: Lane; prs: string }> {
  const run = await runImplement({
    table: oneLaneTable(),
    ...scenario,
    rules: (ctx) => [
      ...rules(ctx, laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix)),
      ...gitRules(ctx, git),
    ],
    before: async (ctx) => {
      await initLane(ctx);
      await scenario.before?.(ctx);
    },
  });
  const prs = (run.out?.prs ?? []).map((p) => `${p.pr}:${p.integrated}`).join();
  return { run, lane: laneOfRun(run), prs };
}

/** Every one-lane run calls no integrator but a join, and logs the free disk of each clean. */
function expectOneLane(run: ImplementRun, opts: Options = {}): void {
  expectEveryImplementCheck(run, opts);
  expect(
    labels(run).filter((l) => l.startsWith("integrate ") && l !== "integrate L-4 join"),
  ).toEqual([]);
  expect(
    run.out?.disk.every((d) => typeof d.freeBefore === "number" && typeof d.freeAfter === "number"),
  ).toBe(true);
}

const at = (run: ImplementRun, label: string) => labels(run).indexOf(label);
const recovered = (what: string): Reply => ({
  ok: true,
  actions: [{ what, why: "the event", check: "the file count" }],
  consult: "",
  note: "",
});

test("the PR branches of one lane stack on its units, each built after the stage before", async () => {
  const { run, lane, prs } = await runLane();
  expectOneLane(run);
  expect(prs).toBe("P1:true,P2:true,P3:true");
  expect(await lane.ref("feature/m-p1")).toBe(await lane.sha("refactor(node): step 2"));
  expect(await lane.ref("feature/m-p2")).toBe(await lane.sha("refactor(node): step 4"));
  expect(await lane.ref("feature/m-p3")).toBe(await lane.sha("refactor(node): step 6"));
  expect(await lane.ref("feature/m-p3")).toBe(await lane.git("git rev-parse HEAD"));
  expect([
    await lane.anc("main", "feature/m-p1"),
    await lane.anc("feature/m-p1", "feature/m-p2"),
    await lane.anc("feature/m-p2", "feature/m-p3"),
  ]).toEqual([true, true, true]);
  expect(at(run, "impl L-3")).toBeGreaterThan(at(run, "point P1 after"));
  expect(at(run, "point P1 after")).toBeGreaterThan(at(run, "review P1 opus 1"));
  expect(at(run, "impl L-5")).toBeGreaterThan(at(run, "point P2 after"));
  expect(promptOf(run, "review P2 opus 1")).toContain("feature/m-p1..HEAD");
  for (const p of ["P1", "P2", "P3"]) expect(at(run, `point ${p} whole`)).toBeGreaterThanOrEqual(0);
  expect(run.out?.unresolved.filter((u) => u.stage === "chain")).toEqual([]);
  expect(run.out?.commits.length).toBeGreaterThan(0);
  expect(run.out?.stoppedLanes).toEqual([]);
  expect(run.out?.disk.map((d) => d.at).join()).toBe("L-1,L-2,P1,L-3,L-4,P2,L-5,L-6,P3");
});

describe("the clean of a lane target", () => {
  const FAKE = {
    gone: [
      "debug/deps/app_bin-1a2b",
      "debug/examples/example_one",
      "debug/incremental/app_bin-x/s-1/dep-graph.bin",
    ],
    stay: [
      "debug/deps/libapp_lib-1a2b.lib",
      "debug/deps/app_bin-1a2b.d",
      "debug/examples/example_one.d",
      "debug/build/foo-1/out/tool",
      "debug/app",
      "debug/deps/notes",
    ],
  };
  /** A fake lane target with an executable outside the run and hostile links to it. */
  const target = async (ctx: ImplementContext) => {
    const { root, outside } = laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix);
    await sh(`mkdir -p ${outside}/inc && echo x > ${outside}/keep && chmod +x ${outside}/keep`);
    for (const f of [...FAKE.gone, ...FAKE.stay])
      await sh(`mkdir -p $(dirname ${root}/target-L/${f}) && echo bin > ${root}/target-L/${f}`);
    await sh(
      `cd ${root}/target-L/debug && chmod +x deps/app_bin-1a2b examples/example_one build/foo-1/out/tool app && chmod -x deps/notes`,
    );
    await sh(
      `ln -s ${outside}/keep ${root}/target-L/debug/deps/evil && mkdir -p ${root}/target-L/release && ln -s ${outside}/inc ${root}/target-L/release/incremental`,
    );
  };
  const exists = (p: string) =>
    sh(`test -e ${p} || test -L ${p}`).then(
      () => true,
      () => false,
    );
  const inTarget = (lane: Lane, f: string) => exists(`${lane.root}/target-L/${f}`);
  const outsideKept = async (lane: Lane) =>
    (await exists(`${lane.outside}/keep`)) && (await exists(`${lane.outside}/inc`));
  /** Runs clean-unit.mjs straight on an input. */
  const clean = async (input: object) => {
    const p = Bun.spawn(["node", path.join(ROOT, "plugin/tools/clean-unit.mjs")], {
      stdin: new Blob([JSON.stringify(input)]),
      stdout: "pipe",
    });
    return JSON.parse(await new Response(p.stdout).text()) as {
      ok: boolean;
      errors: string[];
      removed: string[];
    };
  };

  test("removes the regenerable files, its audits and nothing outside the run", async () => {
    const { run, lane, prs } = await runLane(
      (ctx, l) => [
        firstOfEach(/^impl L-[12]$/, {
          report: "",
          changedPaths: [],
          outsideFiles: [],
          questions: [],
          commands: [],
          noChange: true,
          noChangeReason: "r",
        }),
        {
          // the audit of a no-change claim makes a worktree and a target; L-2 leaves its own dirty
          on: /^audit /,
          reply: async (c) => {
            const [, id, n0] = c.label.split(" ");
            const n = `audit-${id}-${n0}`;
            await l.git(
              `git worktree add -q -b lane/${ctx.table.version}/${n} ${l.root}/wt/${n} lane/${ctx.table.version}/L && mkdir -p ${l.root}/target-${n}/debug && echo b > ${l.root}/target-${n}/debug/x`,
            );
            if (id === "L-2") await sh(`echo dirty > ${l.root}/wt/${n}/scratch.txt`);
            return {
              confirmed: false,
              summary: "s",
              evidence: "e",
              change: "build it",
              resultFile: "f",
            };
          },
        },
      ],
      { before: target },
    );
    expectOneLane(run);
    for (const f of FAKE.gone) expect(await inTarget(lane, f)).toBe(false);
    for (const f of FAKE.stay) expect(await inTarget(lane, f)).toBe(true);
    expect(await outsideKept(lane)).toBe(true);
    expect(await inTarget(lane, "debug/deps/evil")).toBe(true);
    const d1 = run.out?.disk.find((d) => d.at === "L-1");
    const d2 = run.out?.disk.find((d) => d.at === "L-2");
    expect(await exists(`${lane.root}/wt/audit-L-1-0`)).toBe(false);
    expect(await exists(`${lane.root}/target-audit-L-1-0`)).toBe(false);
    expect(await lane.ref("lane/vmock1lane/audit-L-1-0")).toBe("");
    expect(d1?.removed.some((x) => x.startsWith(`${lane.root}/wt/audit-L-1-0 and`))).toBe(true);
    expect(await exists(`${lane.root}/wt/audit-L-2-0`)).toBe(true);
    expect(await exists(`${lane.root}/target-audit-L-2-0`)).toBe(false);
    expect(d2?.kept.some((x) => /uncommitted/.test(x))).toBe(true);
    expect(d1?.removedBytes).toBeGreaterThan(0);
    expect(prs).toBe("P1:true,P2:true,P3:true");
    expect(run.out?.disk.flatMap((d) => d.errors)).toEqual([]);
    // hostile input given straight to clean-unit.mjs touches nothing outside the run directory
    const pfx = run.args.project.runDirPrefix;
    const h1 = await clean({
      root: lane.root,
      runPrefix: pfx,
      repo: lane.wt,
      mode: "all",
      laneTarget: `${lane.root}/../${path.basename(lane.outside)}`,
      laneBranch: "x",
      audits: [
        { wt: lane.outside, target: `${lane.outside}/inc`, branch: "main" },
        {
          wt: `${lane.root}/wt/../../${path.basename(lane.outside)}`,
          target: lane.root,
          branch: "main",
        },
      ],
    });
    const h2 = await clean({
      root: `${lane.root}/..`,
      runPrefix: pfx,
      mode: "all",
      laneTarget: lane.outside,
    });
    const h3 = await clean({
      root: lane.root,
      runPrefix: pfx,
      mode: "all",
      laneTarget: `${lane.root}/target-L/release/incremental`,
    });
    // a run directory without the prefix of the run is refused
    const h4 = await clean({
      root: lane.root,
      runPrefix: "/tmp/other-",
      mode: "all",
      laneTarget: `${lane.root}/target-L`,
    });
    expect([h1.ok, h2.ok, h3.ok, h4.ok]).toEqual([false, false, false, false]);
    expect(h1.errors.filter((e) => e.startsWith("refused"))).toHaveLength(5);
    expect(h1.removed).toEqual([]);
    expect(h4.errors.join()).toMatch(/is not a real directory \/tmp\/other-<version>/);
    expect(await exists(`${lane.root}/target-L`)).toBe(true);
    expect(await outsideKept(lane)).toBe(true);
    expect(await exists(lane.wt)).toBe(true);
  });

  test("with cleanTarget none removes nothing", async () => {
    const { run, lane, prs } = await runLane(() => [], {
      before: target,
      args: { cleanTarget: "none" },
    });
    expectOneLane(run);
    for (const f of [...FAKE.gone, ...FAKE.stay]) expect(await inTarget(lane, f)).toBe(true);
    expect(run.out?.disk.filter((d) => d.removed.length || d.removedBytes)).toEqual([]);
    expect(prs).toBe("P1:true,P2:true,P3:true");
  });

  test("with cleanTarget none in the project file removes nothing, and the input wins", async () => {
    const { run, lane } = await runLane(() => [], {
      before: target,
      edit: (a) => {
        a.project.cleanTarget = "none";
      },
    });
    expectOneLane(run);
    for (const f of [...FAKE.gone, ...FAKE.stay]) expect(await inTarget(lane, f)).toBe(true);
    const own = await runLane(() => [], {
      before: target,
      args: { cleanTarget: "all" },
      edit: (a) => {
        a.project.cleanTarget = "none";
      },
    });
    for (const f of FAKE.gone) expect(await inTarget(own.lane, f)).toBe(false);
  });

  test("below minFreeGB of the project file stops the lane after the recovery role", async () => {
    const { run, prs } = await runLane(() => [], {
      before: target,
      edit: (a) => {
        a.project.minFreeGB = 1e6;
      },
    });
    expectOneLane(run);
    expect(prs).toBe("P1:false,P2:false,P3:false");
    expect(
      run.out?.stoppedLanes.some(
        (x) => x.unit === "L-1" && /below minFreeGB 1000000/.test(x.reason),
      ),
    ).toBe(true);
  });

  test("below minFreeGB stops the lane after the recovery role", async () => {
    const { run, lane, prs } = await runLane(() => [], {
      before: target,
      args: { minFreeGB: 1e6 },
    });
    expectOneLane(run);
    expect(prs).toBe("P1:false,P2:false,P3:false");
    expect(
      run.out?.stoppedLanes.some(
        (x) => x.unit === "L-1" && /below minFreeGB 1000000/.test(x.reason),
      ),
    ).toBe(true);
    expect(at(run, "impl L-2")).toBe(-1);
    for (const f of FAKE.gone) expect(await inTarget(lane, f)).toBe(false);
    expect(run.out?.disk.map((d) => d.at).join()).toBe("L-1,L-1 again");
    expect(at(run, "recover L-1 low-disk")).toBeGreaterThan(at(run, "clean L-1"));
    expect(at(run, "recover L-1 low-disk")).toBeLessThan(at(run, "clean L-1 again"));
  });
});

describe("a unit that cannot be recorded stops its lane and the whole stage", () => {
  /** A unit that stops still cleans, and the whole stage does not run on the stopped lane. */
  const expectStopped = (run: ImplementRun, prs: string) => {
    expect(prs).toBe("P1:true,P2:false,P3:false");
    expect(run.out?.disk.some((d) => d.at === "L-4")).toBe(true);
    expect(at(run, "review whole fable 1")).toBe(-1);
    expect(run.out?.final).toBeFalsy();
    expect(
      run.out?.unresolved.some(
        (u) => u.stage === "whole" && /did not run: .*but the head of the lane is/.test(u.reason),
      ),
    ).toBe(true);
    expect(run.out?.unresolved.filter((u) => u.stage === "chain")).toEqual([]);
    expect(at(run, "impl L-5")).toBe(-1);
    // the stopped lane keeps its commits: nobody is asked to move its head for the whole stage
    expect(labels(run).filter((x) => x.startsWith("recover whole "))).toEqual([]);
  };

  test("with an add-on commit at the tip", async () => {
    const { run, lane, prs } = await runLane(() => [], {}, { addOn: true });
    expectOneLane(run);
    expectStopped(run, prs);
    expect(
      run.out?.failedUnits.some(
        (f) =>
          f.unit === "L-4" &&
          /could not be recorded.*not one commit on the head before the unit/.test(f.reason),
      ),
    ).toBe(true);
    expect(await lane.ref("feature/m-p2")).toBe("");
    expect(at(run, "recover L-4 failed-unit-record-check")).toBeGreaterThan(at(run, "record L-4"));
    expect(at(run, "record L-4 again")).toBeGreaterThan(
      at(run, "recover L-4 failed-unit-record-check"),
    );
  });

  test("with the record of the commit before it", async () => {
    const { run, lane, prs } = await runLane((ctx, l) => [
      {
        on: /^recover P2 pr-branch-check$/,
        reply: { ok: false, actions: [], consult: "", note: "the record is wrong" },
      },
      {
        on: /^record L-4$/,
        reply: async () => ({
          ok: true,
          sha: await l.git("git rev-parse HEAD^"),
          subject: ctx.table.units.find((u) => u.id === "L-4")?.title,
          files: ctx.table.units.find((u) => u.id === "L-4")?.files,
          errors: [],
        }),
      },
    ]);
    expectOneLane(run);
    expectStopped(run, prs);
    expect(run.out?.prs[1]?.note).toMatch(
      /was not made: .*is not the commits|but the head of the lane is/,
    );
    expect([await lane.ref("feature/m-p2"), await lane.ref("feature/m-p3")]).toEqual(["", ""]);
    expect(run.out?.stoppedLanes.some((x) => x.unit === "L-4")).toBe(true);
  });
});

test("a fold of a PR finding moves the PR branch to the folded commit", async () => {
  let preFold = "";
  const { run, lane, prs } = await runLane((_ctx, l) => [
    {
      on: /^review P1 opus 1$/,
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
    {
      on: /^fixup P1/,
      reply: async () => {
        preFold = await l.git("git rev-parse HEAD");
        await l.git("echo fix >> mods/c2/src/lib.rs && git commit -qa --amend --no-edit");
        return { ok: true, note: "" };
      },
    },
  ]);
  expectOneLane(run);
  expect(prs).toBe("P1:true,P2:true,P3:true");
  expect(preFold).not.toBe("");
  expect(await lane.ref("feature/m-p1")).not.toBe(preFold);
  expect(await lane.ref("feature/m-p1")).toBe(await lane.sha("refactor(node): step 2"));
  expect(await lane.anc("feature/m-p1", "feature/m-p2")).toBe(true);
});

test("a round that stops keeps the unit trailers on the commits and says how to remove them", async () => {
  const { run, lane } = await runLane(() => [], {}, { addOn: true });
  const marks = (run.out as unknown as { marks?: { removed: boolean; note: string } }).marks;
  expect(marks?.removed).toBe(false);
  expect(marks?.note).toContain("unit-commit.mjs strip");
  expect(await lane.git("git log --format=%B main..feature/m-p1")).toContain("Round-Unit: L-1");
});

test("a round that built no PR does not name a branch to strip", async () => {
  const run = await runImplement({
    rules: [{ on: /^point PR1 before/, reply: { ok: false, sha: "", errors: ["x"] } }],
  });
  const marks = (run.out as unknown as { marks?: { removed: boolean; note: string } }).marks;
  expect(run.out?.prs.some((p) => p.integrated)).toBe(false);
  expect(marks?.removed).toBe(false);
  expect(marks?.note).not.toContain("unit-commit.mjs strip");
});

test("the commit of a unit is made by the tool from the message of the implementer", async () => {
  const { run, lane, prs } = await runLane(() => []);
  expectOneLane(run);
  expect(prs).toBe("P1:true,P2:true,P3:true");
  // no committer was asked for a commit, and the trailer of the model is on every commit
  expect(labels(run).filter((l) => /^commit \S+ by agent/.test(l))).toEqual([]);
  const messages = await lane.git("git log --format=%B main..feature/m-p3");
  expect(messages).toContain("refactor(node): step 1");
  expect(
    messages.match(/Co-Authored-By: Claude Sonnet 5\.5 <noreply@anthropic\.com>/g),
  ).toHaveLength(Number(await lane.git("git rev-list --count main..feature/m-p3")));
});

test("a change that the implementer did not report goes to the committer, with the reason", async () => {
  // the truncated commit that the committer then makes is the case of the test below
  const { run } = await runLane(() => [], {}, { truncate: true });
  expect(labels(run)).toContain("commit L-3 by agent");
  expect(promptOf(run, "commit L-3 by agent")).toMatch(
    /could not make this one: changed paths that nobody reported: .*base\.txt/,
  );
  expect(labels(run).filter((l) => /^commit L-[12] by agent/.test(l))).toEqual([]);
});

test("a batch is built by one implementer that makes each commit with the tool, and each unit is recorded", async () => {
  const { run, lane } = await runLane(() => [], { table: batchTable() });
  expectEveryImplementCheck(run);
  expect(run.out?.failedUnits).toEqual([]);
  expect(run.out?.prs.map((p) => p.integrated)).toEqual([true, true]);
  expect(labels(run).filter((l) => /^impl L-[123]$/.test(l))).toEqual(["impl L-1"]);
  // one commit for each unit, in order, each with the trailer of the model
  expect((await lane.git("git log --reverse --format=%s main..feature/m-p1")).split("\n")).toEqual([
    "refactor(node): step 1",
    "refactor(node): step 2",
    "refactor(node): step 3",
  ]);
  const bodies = await lane.git("git log --format=%B main..feature/m-p2");
  expect(bodies.match(/Co-Authored-By: Claude Sonnet 5\.5/g)).toHaveLength(5);
  // the units after the batch start on its last commit
  expect(await lane.anc("feature/m-p1", "feature/m-p2")).toBe(true);
});

describe("the fixes of a review", () => {
  const finding = reviewed({
    id: "F1",
    kind: "finding",
    content: "a bug",
    evidence: "e",
    commit: "HEAD",
    score: 3,
    scoreReason: "r",
  });

  test("are folded into the commit that they belong to by the tool, with no committer", async () => {
    const { run, lane, prs } = await runLane((ctx, l) => [
      { on: /^review L-2 sonnet 1$/, nth: 1, reply: finding },
      {
        on: /^fix L-2 sonnet1 0$/,
        reply: async () => {
          const file = ctx.table.units.find((u) => u.id === "L-2")?.files[0] ?? "";
          await l.git(`echo 'the fix' >> ${file}`, l.wtFor("L-2"));
          return {
            resolutions: [
              {
                id: "F1",
                resolution: "fixed",
                productionChanged: true,
                speed: false,
                evidence: "ok",
              },
            ],
            changesByCommit: [{ commit: "HEAD", paths: [file] }],
            outsideFiles: [],
            questions: [],
          };
        },
      },
    ]);
    expectOneLane(run);
    expect(prs).toBe("P1:true,P2:true,P3:true");
    // the fix is in the commit of L-2, and no commit was added or left as a fixup
    const subjects = await lane.git("git log --reverse --format=%s main..feature/m-p1");
    expect(subjects).not.toMatch(/fixup!/);
    expect(subjects.split("\n")).toEqual(
      expect.arrayContaining(["refactor(node): step 1", "refactor(node): step 2"]),
    );
    const file = (await lane.git("git ls-tree -r --name-only feature/m-p1")).includes("mods/c2")
      ? "mods/c2/src/lib.rs"
      : "";
    expect(await lane.git(`git show feature/m-p1:${file}`)).toContain("the fix");
    // the tool did it: the committer agent was not asked
    expect(labels(run).filter((l) => / by agent( retry)?$/.test(l))).toEqual([]);
    expect(run.out?.unresolved.filter((u) => u.id === "(fold)")).toEqual([]);
  });
});

describe("a stage that rewords the title of a recorded commit", () => {
  const finding = reviewed({
    id: "F1",
    kind: "finding",
    content: "the title",
    evidence: "e",
    commit: "HEAD",
    score: 3,
    scoreReason: "r",
  });
  /** Gives the commit of step 1 another title and moves the branches of the range with it. */
  const reword = async (l: Lane) => {
    const title = `${l.root}/title`;
    await sh(`echo 'refactor(node): step 1, reworded' > ${title}`);
    await l.git(
      `GIT_SEQUENCE_EDITOR="sed -i '0,/^pick .*/s##&\\nexec git commit --amend -qF ${title}#'" git rebase -q -i --update-refs main`,
    );
    return { ok: true, note: "" };
  };

  for (const [stage, review, fixup] of [
    ["the PR stage", /^review P1 opus 1$/, /^fixup P1/],
    ["the whole review", /^review whole fable 1$/, /^fixup whole/],
  ] as const)
    test(`goes on when ${stage} rewords it`, async () => {
      const { run, lane, prs } = await runLane((_ctx, l) => [
        { on: review, reply: finding },
        { on: fixup, nth: 1, reply: () => reword(l) },
      ]);
      expectOneLane(run);
      expect(prs).toBe("P1:true,P2:true,P3:true");
      expect(run.out?.failedUnits).toEqual([]);
      expect(run.out?.unresolved.filter((x) => x.stage === "chain")).toEqual([]);
      expect(labels(run).filter((x) => x.startsWith("recover "))).toEqual([]);
      expect(await lane.git("git log --format=%s main..feature/m-p1")).toContain(
        "step 1, reworded",
      );
      const [first] = (run.out?.prs ?? []) as Array<{
        commits?: Array<{ sha: string; message: string }>;
      }>;
      expect(first?.commits?.map((c) => c.message)).toContain("refactor(node): step 1, reworded");
      expect(await lane.anc("feature/m-p1", "feature/m-p2")).toBe(true);
      // the trailers are gone from the finished branches, and the report names the commits there are
      expect(await lane.git("git log --format=%B main..feature/m-p3")).not.toContain("Round-Unit");
      expect(first?.commits?.at(-1)?.sha).toBe(await lane.ref("feature/m-p1"));
    });
});

test("a unit resumed at its review, whose commit a fix pass rewords and folds, is recorded on the new head", async () => {
  let oldSha = "";
  const { run, lane } = await runLane(
    (_ctx, l) => [
      {
        on: /^review L-2 sonnet 1$/,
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
      {
        // the committer rewords the commit and folds the fix into it, so its sha changes
        on: /^fixup L-2 /,
        reply: async () => {
          oldSha = await l.git("git rev-parse HEAD");
          await l.git(
            "echo fix >> mods/c2/src/lib.rs && git commit -qa --amend -m 'refactor(node): step 2, reworded'",
          );
          return { ok: true, note: "" };
        },
      },
    ],
    {
      before: async (ctx) => {
        // two commits of an earlier run; the last one stopped at its review
        const l = laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix);
        const done: Record<string, object> = {};
        for (const u of ctx.table.units.slice(0, 2)) {
          for (const f of u.files)
            await l.git(`mkdir -p $(dirname ${f}) && echo '${u.id} 0' >> ${f}`);
          await l.git(`git add -A && git commit -qm '${u.title}'`);
          done[u.id] = {
            lane: "L",
            sha: await l.git("git rev-parse HEAD"),
            subject: u.title,
            extra: "",
            ...(u.id === "L-2" ? { at: "review" } : {}),
          };
        }
        ctx.args["done"] = done;
      },
    },
  );
  expectOneLane(run);
  const ls = labels(run);
  // the resumed unit is recorded at the first try, with no recovery, on the head it has now
  expect(ls.indexOf("resume L-2")).toBeLessThan(ls.indexOf("review L-2 sonnet 1"));
  expect(ls).toContain("record L-2");
  expect(ls).not.toContain("record L-2 again");
  expect(ls.filter((x) => x.startsWith("recover "))).toEqual([]);
  expect(run.out?.failedUnits).toEqual([]);
  expect(oldSha).not.toBe("");
  const reworded = await lane.sha("refactor(node): step 2, reworded");
  expect(reworded).not.toBe(oldSha);
  // the PR branch is built from the recorded commit, which is the folded one
  expect(await lane.ref("feature/m-p1")).toBe(reworded);
  expect(await lane.anc(oldSha, "feature/m-p1")).toBe(false);
});

describe("a resume of a one-lane round past the end of its first PR", () => {
  /** Three commits of an earlier run, the PR of the first two built, the third stopped at its review. */
  const resumed = (withDonePrs: boolean) =>
    runLane(() => [], {
      before: async (ctx) => {
        const l = laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix);
        const done: Record<string, object> = {};
        const commits: object[] = [];
        for (const u of ctx.table.units.slice(0, 3)) {
          for (const f of u.files)
            await l.git(`mkdir -p $(dirname ${f}) && echo '${u.id} 0' >> ${f}`);
          await l.git(`git add -A && git commit -qm '${u.title}'`);
          const sha = await l.git("git rev-parse HEAD");
          done[u.id] = {
            lane: "L",
            sha,
            subject: u.title,
            extra: "",
            ...(u.id === "L-3" ? { at: "review" } : {}),
          };
          if (u.id !== "L-3") commits.push({ unit: u.id, sha, message: u.title });
          // the branch of the first PR holds its two commits, as the earlier run left it
          if (u.id === "L-2") await l.git(`git branch feature/m-p1 ${sha}`);
        }
        ctx.args["done"] = done;
        if (withDonePrs) ctx.args["donePrs"] = { P1: { commits } };
      },
    });

  test("takes the PR that an earlier run built as it is, and builds the later ones on it", async () => {
    const { run, lane } = await resumed(true);
    const ls = labels(run);
    // the stage of P1 does not run again (the whole review at the end still names it)
    expect(ls).not.toContain("point P1 before");
    expect(ls).not.toContain("review P1 opus 1");
    expect(ls).toContain("resume L-3");
    expect(ls).toContain("point P2 before");
    expect(run.out?.stoppedLanes).toEqual([]);
    expect(run.out?.prs.map((p) => `${p.pr}:${p.integrated}`).join()).toBe(
      "P1:true,P2:true,P3:true",
    );
    expect(await lane.anc("feature/m-p1", "feature/m-p2")).toBe(true);
  });

  test("stops at the stage of that PR without the input that names it", async () => {
    const { run } = await resumed(false);
    expect(run.out?.stoppedLanes.some((x) => /the PR stage of P1 failed/.test(x.reason))).toBe(
      true,
    );
  });
});

test("a second run on the lane without the journal stops before the first unit", async () => {
  let pass = 0;
  let p1 = "";
  const { run, lane } = await runLane(
    () => [],
    {
      between: async (ctx) => {
        p1 = await laneOf(ctx.runDir, ctx.table, ctx.args.project.runDirPrefix).ref("feature/m-p1");
        pass = 1;
      },
    },
    { pass: () => pass },
  );
  expectOneLane(run);
  expect(run.first?.prs.map((p) => p.integrated)).toEqual([true, true, true]);
  expect(run.out?.prs[0]?.integrated).toBe(false);
  expect(
    run.out?.failedUnits.some(
      (f) => f.unit === "L-1" && /not the recorded one after the recovery/.test(f.reason),
    ),
  ).toBe(true);
  expect(await lane.ref("feature/m-p1")).toBe(p1);
});

describe("an unexpected commit on the lane", () => {
  const takeOut =
    (moveMain: boolean) =>
    (_ctx: ImplementContext, l: Lane): Rule[] => [
      {
        // the recovery agent takes the stray commit out (and moves main in the refused case)
        on: /^recover L-2 unexpected-git-history$/,
        reply: async () => {
          await l.git(
            `git update-ref refs/rounds/vmock/backup/L HEAD && git reset -q --hard HEAD^${moveMain ? " && git branch -f main HEAD" : ""}`,
          );
          return {
            ok: true,
            actions: [
              {
                what: "reset the lane to the recorded sha",
                why: "a stray commit",
                check: "git diff refs/rounds/vmock/backup/L HEAD names stray.txt only",
              },
            ],
            consult: "",
            note: "",
          };
        },
      },
    ];

  test("is taken out by the recovery role before the next unit", async () => {
    const { run, prs } = await runLane(takeOut(false), {}, { stray: true });
    expectOneLane(run);
    expect(prs).toBe("P1:true,P2:true,P3:true");
    const order = [
      "history L-2",
      "recover L-2 unexpected-git-history",
      "history L-2 again",
      "impl L-2",
    ].map((l) => at(run, l));
    expect(order.every((x, i) => i === 0 || x > (order[i - 1] ?? 0))).toBe(true);
    expect(promptOf(run, "recover L-2 unexpected-git-history")).toMatch(
      /no unit record names: \[".{8}: chore: a stray commit"\]/,
    );
    expect(run.out?.refusedOperations).toEqual([]);
  });

  test("is taken out although the recovery role wrote the commit below it again", async () => {
    const { run, prs } = await runLane(
      (_ctx, l) => [
        {
          on: /^recover L-2 unexpected-git-history$/,
          reply: async () => {
            await l.git(
              "git reset -q --hard HEAD^ && git commit -q --amend -m 'written again' -m 'Round-Unit: L-1'",
            );
            return recovered("rewrote the commit of L-1 without the stray one");
          },
        },
      ],
      {},
      { stray: true },
    );
    expectOneLane(run);
    expect(prs).toBe("P1:true,P2:true,P3:true");
    expect(at(run, "verify L-2")).toBeLessThan(at(run, "impl L-2"));
    expect(run.out?.stoppedLanes).toEqual([]);
  });

  test("whose repair moves main is refused and stops the lane", async () => {
    const { run } = await runLane(takeOut(true), {}, { stray: true });
    expectOneLane(run);
    expect(run.out?.refusedOperations).toHaveLength(1);
    expect(run.out?.refusedOperations[0]?.errors.join()).toMatch(/the protected branch main moved/);
    expect(
      run.out?.stoppedLanes.some((x) => x.unit === "L-2" && x.reason.startsWith("refused:")),
    ).toBe(true);
    expect(at(run, "impl L-2")).toBe(-1);
    expect(labels(run).filter((x) => /^recover \S+ stopped-lane/.test(x))).toEqual([]);
    expect(run.out?.recovery.some((r) => r.event === "unexpected git history")).toBe(true);
  });
});

test("a commit from a truncated index is rebuilt by the recovery role", async () => {
  const { run, lane, prs } = await runLane(
    (_ctx, l) => [
      {
        on: /^recover L-3 truncated-tree$/,
        reply: async () => {
          await l.git(
            "git update-ref refs/rounds/vmock/backup/L HEAD && git checkout HEAD^ -- base.txt mods/c1 mods/c2 && git commit -q --amend --no-edit",
          );
          return recovered("rebuilt the commit with the full tree");
        },
      },
    ],
    {},
    { truncate: true },
  );
  expectOneLane(run);
  expect(prs).toBe("P1:true,P2:true,P3:true");
  expect(at(run, "record L-3")).toBeLessThan(at(run, "recover L-3 truncated-tree"));
  expect(at(run, "recover L-3 truncated-tree")).toBeLessThan(at(run, "record L-3 again"));
  expect(promptOf(run, "recover L-3 truncated-tree")).toMatch(
    /deletes 3 paths outside the unit.s files and the reported paths: \["base.txt","mods\/c1\/src\/lib.rs","mods\/c2\/src\/lib.rs"\]/,
  );
  expect(await lane.git("git ls-tree -r --name-only feature/m-p2")).toContain("mods/c1/src/lib.rs");
});

test("a fork on one lane is joined by cherry-picks in the order of the PR", async () => {
  const run = await runImplement({
    table: oneForkTable(),
    rules: (ctx) => gitRules(ctx),
    before: initLane,
  });
  expectOneLane(run);
  const lane = laneOfRun(run);
  expect((await lane.git("git log --reverse --format=%s main..feature/m-p1")).split("\n")).toEqual([
    "refactor(node): step 1",
    "refactor(node): step 3",
    "refactor(node): step 2",
    "refactor(node): step 4",
  ]);
  expect(run.out?.prs.map((p) => p.integrated)).not.toContain(false);
  expect(labels(run).filter((l) => l.startsWith("recover "))).toEqual([]);
  expect(await lane.git("git rev-parse lane/vmock1fork/L+x")).not.toBe(
    await lane.sha("refactor(node): step 2"),
  );
  expect(labels(run)).toContain("integrate L-4 join");
  expect(
    await sh(`test -e ${lane.root}/target-L+x`).then(
      () => true,
      () => false,
    ),
  ).toBe(false);
});

test("forks that the needs of a join name in another order are joined in the order of the table", async () => {
  const run = await runImplement({
    table: twoForkTable(),
    rules: (ctx) => gitRules(ctx),
    before: initLane,
  });
  expectEveryImplementCheck(run);
  expect(run.out?.failedUnits).toEqual([]);
  expect(run.out?.prs.map((p) => p.integrated)).toEqual([true, true]);
  expect(labels(run).filter((l) => l.startsWith("recover "))).toEqual([]);
});

test("a whole stage whose worktree cannot be detached does not run", async () => {
  const run = await runImplement({
    rules: [{ on: /^head whole/, reply: { ok: false, note: "the worktree is in use" } }],
  });
  expectEveryImplementCheck(run);
  expect(labels(run).filter((x) => x.startsWith("review whole "))).toEqual([]);
  expect(run.out?.final).toBeFalsy();
  expect(
    run.out?.unresolved.some(
      (u) =>
        u.stage === "whole" &&
        /could not be detached at feature\/part-4: the worktree is in use/.test(u.reason),
    ),
  ).toBe(true);
});

describe("a repair on a real repository", () => {
  const repairing =
    (command: string) =>
    (_: ImplementContext, lane: Lane): Rule[] => [
      {
        on: /^impl L-2$/,
        nth: [1],
        reply: built({ changedPaths: [], blocked: "the commit below is wrong" }),
      },
      {
        on: /^consult L-2/,
        reply: (c) =>
          consultAnswer(c, {
            choice: "repair",
            repair: "write the commit of L-1 again",
            contains: [],
          }),
      },
      {
        on: /^recover L-2 repair$/,
        reply: async () => {
          await lane.git(command);
          return { ok: true, actions: [], consult: "", note: "done" };
        },
      },
    ];

  test("records the new commits, so that the unit starts again and the round goes on", async () => {
    const { run } = await runLane(
      repairing("git commit -q --amend -m 'written again' -m 'Round-Unit: L-1'"),
    );
    expectEveryImplementCheck(run);
    expect(run.out?.failedUnits).toEqual([]);
    expect(run.out?.prs.map((p) => p.integrated)).not.toContain(false);
    expect(labels(run).filter((l) => l.startsWith("recover "))).toEqual(["recover L-2 repair"]);
  });

  test("stops the lane when it lost the commit of a unit", async () => {
    const { run } = await runLane(repairing("git reset -q --hard main"));
    expect(run.out?.failedUnits.find((f) => f.unit === "L-2")?.reason).toContain(
      "does not hold the commit of L-1",
    );
    expect(run.out?.stoppedLanes.map((l) => l.unit)).toContain("L-2");
  });
});
