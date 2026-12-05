// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect, test } from "bun:test";

import { expectEveryDesignCheck } from "./checks.ts";
import { runDesign } from "./support.ts";

test("a failed check of units.json is fixed by the units writer", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^check units\.json 1$/,
        reply: { ok: false, errors: ["A-2: needs B-9, which is not a unit"], warnings: [] },
      },
      { on: /^check units\.json 2$/, reply: { ok: true, errors: [], warnings: [] } },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "fix units.json 1")).toBe(true);
});

test("more than 10 shared-file warnings are grouped by file", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^check units\.json 1$/,
        reply: {
          ok: true,
          errors: [],
          warnings: [
            ...Array.from(
              { length: 12 },
              (_, i) =>
                `A-${i + 1} and B-${i + 1} both touch the shared file ${i % 3 ? "mods/a.src" : "mods/b.src"}`,
            ),
            "a warning of another form",
          ],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.out?.unitsJson?.warningsByFile?.map((g) => [g.file, g.count])).toEqual([
    ["mods/b.src", 4],
    ["mods/a.src", 8],
  ]);
});

const hint = (prompt: string) =>
  /about (\d+) agents at once, (\d+) of them running code/.exec(prompt)?.slice(1);
const writes = (run: Awaited<ReturnType<typeof runDesign>>) =>
  run.calls.filter((c) => c.opts.role === "units-writer");

test("the units writer is told the limits of the round as a hint", async () => {
  const run = await runDesign({ args: { maxAgents: 3, maxExec: 2 } });
  expectEveryDesignCheck(run);
  expect(writes(run).length).toBeGreaterThan(0);
  for (const c of writes(run)) expect(hint(c.prompt)).toEqual(["3", "2"]);
});

test("planMaxAgents and planMaxExec set the hint of the units writer, not the limits", async () => {
  const run = await runDesign({ args: { planMaxAgents: 6, planMaxExec: 4 } });
  expectEveryDesignCheck(run);
  for (const c of writes(run)) expect(hint(c.prompt)).toEqual(["6", "4"]);
});

test("planMaxExec of the project file is used when the input has none", async () => {
  const run = await runDesign({
    args: {
      project: { askKinds: { design: ["test platform"] }, planMaxAgents: 5, planMaxExec: 3 },
    },
  });
  expectEveryDesignCheck(run);
  for (const c of writes(run)) expect(hint(c.prompt)).toEqual(["5", "3"]);
});
