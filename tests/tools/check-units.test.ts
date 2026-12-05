// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each test writes a units table and a design file to a temporary directory.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/check-units.mjs");

const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "check-units-")));
await fs.writeFile(path.join(dir, "A.md"), "# A\n\n## 1\n");
const unit = (id: string, lane: string, extra: object = {}) => ({
  id,
  design: "A.md",
  section: "1",
  model: "sonnet",
  lane,
  needs: [],
  kind: "commit",
  title: `do ${id}`,
  files: [`${id}.rs`],
  checks: [],
  measureRequests: [],
  ...extra,
});
/** The JSON that the tool prints. */
interface Report {
  ok: boolean;
  errors: string[];
  warnings: string[];
}
let n = 0;
const check = async (
  units: { id: string }[],
  prs = [{ id: "PR1", branch: "feature/x", units: units.map((u) => u.id) }],
): Promise<Report> => {
  const file = path.join(dir, `units-${++n}.json`);
  await fs.writeFile(file, JSON.stringify({ version: "v", prs, units }));
  try {
    return JSON.parse(execFileSync("node", [TOOL, file, dir], { encoding: "utf8" }));
  } catch (e) {
    return JSON.parse((e as { stdout: string }).stdout);
  }
};

test("a branch that is not a name is an error", async () => {
  const r = await check([unit("A-1", "W"), unit("A-2", "W", { branch: "" })]);
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-2: branch is not a name of letters, digits, _ or -",
  );
});

test("a branch name that cannot name a worktree is an error", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x/y" }),
    unit("A-2", "W", { needs: ["A-1"] }),
  ]);
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-1: branch is not a name of letters, digits, _ or -",
  );
});

test("a branch unit in another PR than its join is an error", async () => {
  const r = await check(
    [
      unit("A-1", "W"),
      unit("A-2", "W", { branch: "x" }),
      unit("A-3", "W"),
      unit("A-4", "W", { needs: ["A-2"] }),
    ],
    [
      { id: "PR1", branch: "feature/a", units: ["A-1", "A-2", "A-3"] },
      { id: "PR2", branch: "feature/b", units: ["A-4"] },
    ],
  );
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-2 (branch x) is in PR1, but its join A-4 is in PR2",
  );
});

test("with one lane a unit placed before the latest unit of the PR below, in the order of the commits, is an error", async () => {
  const r = await check(
    [unit("A-1", "W"), unit("A-2", "W"), unit("A-3", "W")],
    [
      { id: "PR1", branch: "feature/a", units: ["A-3", "A-1"] },
      { id: "PR2", branch: "feature/b", units: ["A-2"] },
    ],
  );
  expect(r.errors, JSON.stringify(r)).toContain(
    "PR2: unit A-2 comes before A-3 (PR1) in lane W; with one lane the PRs follow the order of the commits of the lane",
  );
});

test("with one lane the PRs follow the order of the commits after the joins, not the table order", async () => {
  // the commits of the lane are A-1, A-3, then A-2 cherry-picked at its join A-4
  const r = await check(
    [
      unit("A-1", "W"),
      unit("A-2", "W", { branch: "x" }),
      unit("A-3", "W"),
      unit("A-4", "W", { needs: ["A-2"] }),
    ],
    [
      { id: "PR1", branch: "feature/a", units: ["A-1", "A-3"] },
      { id: "PR2", branch: "feature/b", units: ["A-2", "A-4"] },
    ],
  );
  expect(r.errors).toEqual([]);
});

test("a branch unit that needs a unit of another branch is an error", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x" }),
    unit("A-2", "W", { branch: "y", needs: ["A-1"] }),
  ]);
  expect(r.errors, JSON.stringify(r)).toContain("A-2 (branch y) needs A-1 of another branch x");
});

test("a branch unit may need a unit of its own branch", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x" }),
    unit("A-2", "W", { branch: "x", needs: ["A-1"] }),
    unit("A-3", "W", { needs: ["A-2"] }),
  ]);
  expect(r.errors).toEqual([]);
});

test("a join placed before the last unit of the branch it needs is an error", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x" }),
    unit("A-2", "W", { needs: ["A-1"] }),
    unit("A-3", "W", { branch: "x" }),
  ]);
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-2 joins the branch x of lane W before its last unit A-3",
  );
});

test("units of two branches of one lane that touch one file give a warning, not an error", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x", files: ["s.rs"] }),
    unit("A-2", "W", { branch: "y", files: ["s.rs"] }),
    unit("A-3", "W", { needs: ["A-1", "A-2"] }),
  ]);
  expect(r.errors).toEqual([]);
  expect(r.warnings, JSON.stringify(r)).toContain(
    "A-1 (branch x) and A-2 (branch y) of lane W can run at the same time and both touch s.rs",
  );
});

test("a lane unit and a branch unit that can run at the same time and touch one file give the same warning", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x", files: ["s.rs"] }),
    unit("A-2", "W", { files: ["s.rs"] }),
    unit("A-3", "W", { needs: ["A-1"] }),
  ]);
  expect(r.errors).toEqual([]);
  expect(r.warnings, JSON.stringify(r)).toContain(
    "A-1 (branch x) and A-2 (the lane) of lane W can run at the same time and both touch s.rs",
  );
});

test("a branch that no unit of its lane joins is an error", async () => {
  const r = await check([unit("A-1", "W"), unit("A-2", "W", { branch: "x" })]);
  expect(r.errors, JSON.stringify(r)).toContain("the branch x of lane W is joined by no unit");
});

test("a lane that waits for a lane which the run starts after it gives the valve warning", async () => {
  // the run starts W2 first, since both are waited for and W2 is longer, but W2 waits for W1
  const r = await check([
    unit("A-1", "W1"),
    unit("A-2", "W1"),
    unit("B-1", "W2", { needs: ["A-2"] }),
    unit("B-2", "W2"),
    unit("B-3", "W2"),
    unit("C-1", "W3", { needs: ["B-3"] }),
    unit("C-2", "W3"),
  ]);
  expect(r.errors).toEqual([]);
  expect(r.warnings, JSON.stringify(r)).toContain(
    "lane W2 waits for lane W1, which the run starts after it: the plan may rely on starting a lane over the limit",
  );
});

test("a lane that others wait for starts before a longer lane, so it gives no valve warning", async () => {
  const r = await check([
    unit("A-1", "W1"),
    unit("A-2", "W1"),
    unit("B-1", "W2", { needs: ["A-2"] }),
    unit("B-2", "W2"),
    unit("B-3", "W2"),
  ]);
  expect(
    r.warnings.some((w) => w.includes("over the limit")),
    JSON.stringify(r),
  ).toBe(false);
});

test("two units of one branch that touch one file give no warning, since they run one after another", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x", files: ["s.rs"] }),
    unit("A-2", "W", { branch: "x", files: ["s.rs"], needs: ["A-1"] }),
    unit("A-3", "W", { needs: ["A-2"] }),
  ]);
  expect(r.warnings).toEqual([]);
});

test("a branch unit and a lane unit after the join that touch one file give no warning", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x", files: ["s.rs"] }),
    unit("A-2", "W", { branch: "y" }),
    unit("A-3", "W", { needs: ["A-1", "A-2"], files: ["s.rs"] }),
  ]);
  expect(r.warnings).toEqual([]);
});

test("a join follows the last unit of a branch even when it needs only an earlier one", async () => {
  const r = await check([
    unit("A-1", "W", { branch: "x" }),
    unit("A-2", "W", { branch: "x", files: ["s.rs"], needs: ["A-1"] }),
    unit("A-3", "W", { needs: ["A-1"] }),
    unit("A-4", "W", { branch: "z", files: ["s.rs"] }),
    unit("A-5", "W", { needs: ["A-4"] }),
  ]);
  expect(r.warnings).toEqual([]);
});

test("a unit that waits for a unit of a lane that starts after its own is an error", async () => {
  const r = await check([
    unit("A-1", "W1", { needs: ["B-1"] }),
    unit("A-2", "W1"),
    unit("B-1", "W2"),
    unit("B-2", "W2"),
  ]);
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-1 (lane W1) waits for B-1 of lane W2, which starts after it",
  );
});

test("an order dependency on a lane that starts later is an error too", async () => {
  const r = await check([
    unit("A-1", "W1", { after: ["B-1"] }),
    unit("A-2", "W1"),
    unit("B-1", "W2"),
    unit("B-2", "W2"),
  ]);
  expect(r.errors, JSON.stringify(r)).toContain(
    "A-1 (lane W1) waits for B-1 of lane W2, which starts after it",
  );
});

test("a need on a lane that starts earlier warns that the lane is rebased", async () => {
  const r = await check([
    unit("B-1", "W2"),
    unit("B-2", "W2"),
    unit("A-1", "W1", { needs: ["B-1"] }),
    unit("A-2", "W1"),
  ]);
  expect(r.errors).toEqual([]);
  expect(r.warnings, JSON.stringify(r)).toContain(
    "A-1 (lane W1) needs B-1 of lane W2: the lane is rebased onto its commit",
  );
});

test("a lane with one unit gives no warning", async () => {
  const r = await check([
    unit("A-1", "W1"),
    unit("B-1", "W2"),
    unit("B-2", "W2", { needs: ["B-1"] }),
  ]);
  expect(r.warnings).toEqual([]);
});

test("a unit that follows the one before it in its lane with no dependency gives a warning", async () => {
  const r = await check([unit("A-1", "W"), unit("A-2", "W")]);
  expect(r.ok).toBe(true);
  expect(r.warnings.filter((w) => w.includes("only follows A-1"))).toHaveLength(1);
});

test("a unit that needs the one before it, directly or through another unit, gives no such warning", async () => {
  const r = await check([
    unit("A-1", "W"),
    unit("A-2", "W", { needs: ["A-1"] }),
    unit("A-3", "W", { needs: ["A-2"] }),
  ]);
  expect(r.warnings).toEqual([]);
});

test("a unit that follows by after gives no such warning", async () => {
  const r = await check([unit("A-1", "W"), unit("A-2", "W", { after: ["A-1"] })]);
  expect(r.warnings).toEqual([]);
});

test("the critical path and the width of each step are reported", async () => {
  const r = await check([
    unit("A-1", "W1"),
    unit("A-2", "W1", { needs: ["A-1"] }),
    unit("B-1", "W2"),
    unit("C-1", "W3", { needs: ["A-2", "B-1"] }),
  ]);
  expect(r).toMatchObject({ criticalPath: ["A-1", "A-2", "C-1"], widths: [2, 1, 1] });
});

test("the check reads any file it is given, such as the live plan", async () => {
  const file = path.join(dir, "units.run.json");
  await fs.writeFile(
    file,
    JSON.stringify({
      version: "v",
      prs: [{ id: "PR1", branch: "feature/x", units: ["A-1", "A-2"] }],
      units: [unit("A-1", "W"), unit("A-2", "W", { needs: ["A-1"] })],
    }),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, file, dir], {
      encoding: "utf8",
    }),
  );
  expect(r).toMatchObject({ ok: true, errors: [], warnings: [] });
});

test("without a root the design files are read from the working directory", async () => {
  const file = path.join(dir, `units-${++n}.json`);
  await fs.writeFile(
    file,
    JSON.stringify({
      version: "v",
      prs: [{ id: "PR1", branch: "feature/x", units: ["A-1", "A-2"] }],
      units: [unit("A-1", "W"), unit("A-2", "W", { needs: ["A-1"] })],
    }),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, file], {
      cwd: dir,
      encoding: "utf8",
    }),
  );
  expect(r).toMatchObject({ ok: true, errors: [], warnings: [] });
});

test("a unit whose units of other lanes are not on one line gives one warning for its line", async () => {
  const r = await check([
    unit("B-1", "W1"),
    unit("C-1", "W2"),
    unit("A-1", "W3", { needs: ["B-1", "C-1"] }),
    unit("A-2", "W3"),
  ]);
  const apart = r.warnings.filter((w) => w.includes("not on one line"));
  expect(apart, JSON.stringify(r)).toEqual([
    "A-1 (lane W3) needs units of other lanes that are not on one line (B-1, C-1): it waits for the PR branch that holds them all, or goes to the decision agent",
  ]);
});

test("units of other lanes of which one holds the others give no warning of a line", async () => {
  const r = await check([
    unit("B-1", "W1"),
    unit("C-1", "W2", { needs: ["B-1"] }),
    unit("A-1", "W3", { needs: ["B-1", "C-1"] }),
  ]);
  expect(
    r.warnings.some((w) => w.includes("not on one line")),
    JSON.stringify(r),
  ).toBe(false);
});
