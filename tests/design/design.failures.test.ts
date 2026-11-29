// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect, test } from "bun:test";

import { expectEveryDesignCheck } from "./checks.ts";
import { heavy, idsIn, runDesign } from "./support.ts";

/** The decisions of kind failure that name a label. */
const failures = (run: Awaited<ReturnType<typeof runDesign>>, label: string) =>
  (run.out?.decisions ?? []).filter(
    (d) => d.kind === "failure" && d.question.includes(`"${label}"`),
  );

test("a reviewer that fails twice is decided as a failure", async () => {
  const run = await runDesign({ rules: [{ on: /^review B r1 /, reply: null }] });
  expectEveryDesignCheck(run);
  expect(failures(run, "review B r1 sonnet")).toHaveLength(1);
});

test("a fixer that fails twice is decided as a failure", async () => {
  const run = await runDesign({
    rules: [
      { on: /^review A r1 /, reply: { production: [heavy(7)] } },
      { on: /^fix A r1( retry)?$/, reply: null },
    ],
  });
  expectEveryDesignCheck(run);
  expect(failures(run, "fix A r1")).toHaveLength(1);
});

test("a units writer that fails twice is decided as a failure", async () => {
  const run = await runDesign({ rules: [{ on: /^write U( retry)?$/, reply: null }] });
  expectEveryDesignCheck(run);
  expect(failures(run, "write U")).toHaveLength(1);
});

test("a writer that fails twice is decided as a failure", async () => {
  const run = await runDesign({ rules: [{ on: /^write B opus( retry)?$/, reply: null }] });
  expectEveryDesignCheck(run);
  expect(failures(run, "write B opus")).toHaveLength(1);
});

test("a plan finding, an open question and a dead reviewer reach no owner question", async () => {
  const run = await runDesign({
    rules: [
      { on: /^review A /, reply: { production: [heavy(7)] } },
      {
        on: /^review B r1 /,
        reply: {
          production: [
            heavy(7, "00-PLAN.md names the wrong P item", { design: "plan" }),
            heavy(4, "a light finding of B"),
          ],
        },
      },
      { on: /^review C r1 /, reply: null },
      {
        on: /^fix B r1$/,
        reply: (c) => ({
          resolutions: idsIn(c.prompt).map((id) => ({
            id,
            resolution: "fixed",
            evidence: "section 2",
          })),
          openQuestions: [{ title: "Is P2 or P3 the owner of the event order?" }],
        }),
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.out && "ownerQuestions" in run.out).toBe(false);
});
