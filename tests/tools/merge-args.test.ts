// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/merge-args.mjs");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "merge-args-"));
await fs.writeFile(
  path.join(dir, "rules.json"),
  JSON.stringify({ common: ["a.md", "b.md"], roles: { decider: ["d.md"], writer: ["w.md"] } }),
);
await fs.writeFile(
  path.join(dir, "GOAL.md"),
  "# Goal\n\n## Designs\n\n### A: Pointer\n\n### B: Focus\n",
);
// the plan of the design round has the same chapters, and the goal file may be the plan
await fs.writeFile(
  path.join(dir, "PLAN.md"),
  "# Plan\n\n## Requirements\n\n### A: Pointer\n\n### B: Focus\n",
);
await fs.writeFile(
  path.join(dir, "rules-impl.json"),
  JSON.stringify({
    common: ["a.md"],
    roles: { reviewer: ["design-only.md"] },
    implCommon: ["<outDir>/FEEDBACK.md", "a.md"],
    implRoles: { reviewer: ["r.md"], committer: ["c.md"] },
  }),
);
await fs.writeFile(path.join(dir, "project.json"), JSON.stringify({ runDirPrefix: "/tmp/p-" }));

/** Runs the tool on the input written to `name` in the directory, with `flags` before its path. */
const merge = async (name: string, input: object, flags: string[] = []) => {
  await fs.writeFile(path.join(dir, name), JSON.stringify({ root: dir, ...input }));
  return JSON.parse(
    execFileSync("node", [TOOL, ...flags, path.join(dir, name)], {
      encoding: "utf8",
      stdio: "pipe",
    }),
  );
};
const run = (designs: object) => merge("designs.json", designs);
const runImpl = (units: object) => merge("units.json", units, ["--impl"]);
const failure = async (go: () => Promise<unknown>) => {
  try {
    await go();
  } catch (e) {
    return (e as { stderr: string }).stderr;
  }
  return null;
};
const fails = (units: object) => failure(() => runImpl(units));
const two = [
  { letter: "A", chapter: "A: Pointer" },
  { letter: "B", chapter: "B: Focus" },
];

test("the rules of designs.json follow the project's lists, a path once", async () => {
  const out = await run({
    rulesFile: "rules.json",
    rules: { common: ["b.md", "c.md"], roles: { decider: ["d2.md"], measurer: ["m.md"] } },
  });
  expect(out.rules.common).toEqual(["a.md", "b.md", "c.md"]);
  expect(out.rules.roles.decider).toEqual(["d.md", "d2.md"]);
  // only in the project's file
  expect(out.rules.roles.writer).toEqual(["w.md"]);
  // only in designs.json
  expect(out.rules.roles.measurer).toEqual(["m.md"]);
  expect(out.rulesFile).toBeUndefined();
});

test("without rulesFile the rules of designs.json are taken as they are", async () => {
  const out = await run({ rules: { common: ["x.md"], roles: { writer: ["w.md"] } } });
  expect(out.rules).toEqual({ common: ["x.md"], roles: { writer: ["w.md"] } });
});

test("designs whose chapters are headings of the goal file pass", async () => {
  const out = await runImpl({ goal: "GOAL.md", designs: two, units: { letter: "U" } });
  expect(out.designs).toEqual(two);
});

test("a chapter that is no heading of the goal file is an error", async () => {
  expect(
    await fails({ goal: "GOAL.md", designs: [two[0], { letter: "C", chapter: "C: Scroll" }] }),
  ).toMatch(/C: the chapter "C: Scroll" is no heading of GOAL\.md/);
  // the units' chapter too
  expect(
    await fails({ goal: "GOAL.md", designs: two, units: { letter: "U", chapter: "U: Units" } }),
  ).toMatch(/U: the chapter "U: Units"/);
  // a part of a heading is no heading
  expect(await fails({ goal: "GOAL.md", designs: [{ letter: "A", chapter: "Pointer" }] })).toMatch(
    /A: the chapter "Pointer"/,
  );
});

test("a goal file that does not exist is an error", async () => {
  expect(await fails({ goal: "MISSING.md", designs: two })).toMatch(
    /the goal file MISSING\.md does not exist/,
  );
});

test("the design round takes its chapters from the plan, PLAN.md of the artifact directory", async () => {
  expect((await run({ designs: two })).designs).toEqual(two);
  const bad = (input: object) => failure(() => run(input));
  expect(await bad({ designs: [two[0], { letter: "C", chapter: "C: Scroll" }] })).toMatch(
    /C: the chapter "C: Scroll" is no heading of PLAN\.md/,
  );
  expect(await bad({ outDir: "nowhere", designs: two })).toMatch(
    /the plan nowhere[\\/]PLAN\.md does not exist/,
  );
});

test("the implementation round may take the plan as its goal file", async () => {
  expect((await runImpl({ goal: "PLAN.md", designs: two })).designs).toEqual(two);
});

test("a design without a letter is named by its file", async () => {
  expect(
    await fails({ goal: "GOAL.md", designs: [{ file: "C-scroll.md", chapter: "C: Scroll" }] }),
  ).toMatch(/^C-scroll\.md: the chapter "C: Scroll"/);
});

test("--impl merges common, implCommon and implRoles with the rules of units.json", async () => {
  const out = await runImpl({
    goal: "GOAL.md",
    rulesFile: "rules-impl.json",
    units: [{ id: "A-1" }],
    rules: { common: ["u.md"], roles: { reviewer: ["r2.md"] } },
  });
  // common, then implCommon, then units.json, a path once
  expect(out.rules.common).toEqual(["a.md", "<outDir>/FEEDBACK.md", "u.md"]);
  // implRoles only, never the design round's roles
  expect(out.rules.roles).toEqual({ reviewer: ["r.md", "r2.md"], committer: ["c.md"] });
  expect(out.units).toEqual([{ id: "A-1" }]);
  expect(out.rulesFile).toBeUndefined();
});

test("the project file is printed as project in both rounds", async () => {
  let out = await runImpl({
    goal: "GOAL.md",
    rulesFile: "rules-impl.json",
    projectFile: "project.json",
  });
  expect(out.project).toEqual({ runDirPrefix: "/tmp/p-" });
  expect(out.projectFile).toBeUndefined();
  out = await run({ projectFile: "project.json" });
  expect(out.project).toEqual({ runDirPrefix: "/tmp/p-" });
  expect(out.projectFile).toBeUndefined();
});
