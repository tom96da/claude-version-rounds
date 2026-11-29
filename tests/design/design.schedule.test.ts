// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { expectEveryDesignCheck, expectSecondOpus } from "./checks.ts";
import { heavy, runDesign } from "./support.ts";

test("a run without findings settles every design", async () => {
  const run = await runDesign();
  expectEveryDesignCheck(run);
  expect(run.out?.designs?.map((d) => [d.letter, d.settled])).toEqual([
    ["A", true],
    ["B", true],
    ["C", true],
    ["U", true],
  ]);
});

test("a design reviews in its own time while another repeats a round", async () => {
  const run = await runDesign({
    rules: [{ on: /^review A r1 /, reply: { production: [heavy(7)] } }],
  });
  expectEveryDesignCheck(run);
  const b3 = run.calls.find((c) => c.label === "review B r3 opus");
  const a2 = run.calls.find((c) => c.label === "review A r2 sonnet");
  expect(b3?.start ?? Infinity).toBeLessThan(a2?.end ?? 0);
});

test("a design whose every review finds a heavy finding stops at the cap of 8", async () => {
  const run = await runDesign({ rules: [{ on: /^review A /, reply: { production: [heavy(7)] } }] });
  expectEveryDesignCheck(run);
  expect(run.calls.filter((c) => /^review A r\d+ /.test(c.label)).length).toBeLessThanOrEqual(8);
});

describe("an Opus review with three heavy findings", () => {
  test("is followed by a second Opus review", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review B r\d+ opus/,
          nth: 1,
          reply: { production: [heavy(7, "f1"), heavy(6, "f2"), heavy(8, "f3")] },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectSecondOpus(run);
  });

  test("is followed by a second Opus review when the fixer rejects them all", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review B r3 opus/,
          reply: { production: [heavy(7, "f1"), heavy(6, "f2"), heavy(8, "f3")] },
        },
        {
          on: /^fix B r3$/,
          reply: {
            resolutions: ["Br3-1", "Br3-2", "Br3-3"].map((id) => ({
              id,
              resolution: "rejected",
              evidence: "x.src:1",
            })),
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectSecondOpus(run);
  });

  test("of the units design is followed by a second Opus review", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review U r3 opus/,
          reply: { production: [heavy(7, "u1"), heavy(7, "u2"), heavy(9, "u3")] },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectSecondOpus(run);
  });
});

test("a heavy finding of the units review repeats the units round", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^review U /,
        nth: 1,
        reply: { production: [heavy(7, "a unit order that cannot be built")] },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "review U r2 sonnet")).toBe(true);
});

test("a whole-review finding on a design at its cap is decided", async () => {
  const run = await runDesign({
    rules: [
      { on: /^review A /, reply: { production: [heavy(7)] } },
      {
        on: /^whole review fable$/,
        reply: { production: [heavy(7, "whole on A", { design: "A" })] },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => /^fix A r\d+$/.test(c.label))).toBe(true);
});
