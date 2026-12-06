// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { expectCrossRouted, expectEveryDesignCheck } from "./checks.ts";
import { DECIDED, heavy, idsIn, runDesign } from "./support.ts";

describe("a finding that names another design", () => {
  test("of the units review goes to the fixer of that design", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review U /,
          nth: 1,
          reply: {
            production: [
              heavy(7, "C-example.md lands its tests before the operation of A", { design: "C" }),
            ],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectCrossRouted(run);
  });

  test("of the whole review goes to the fixer of that design", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^whole review fable$/,
          reply: {
            production: [
              heavy(7, "B and C decide the order of the events differently", { design: "B" }),
            ],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectCrossRouted(run);
  });

  test("past the cap of the units design goes to the fixer of that design", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review U r5 fable/,
          reply: { production: [heavy(8, "C contradicts the unit order", { design: "C" })] },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expectCrossRouted(run);
  });
});

describe("a resolution of the fixer", () => {
  test("that rejects a finding owes no review", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review A /,
          nth: [1, 2],
          reply: { production: [heavy(7, "the promise of the first operation is ambiguous")] },
        },
        {
          on: /^fix A r/,
          reply: (c) => ({
            resolutions: idsIn(c.prompt).map((id) => ({
              id,
              resolution: "rejected",
              evidence: "src/a/b.src:42",
            })),
          }),
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "review A r2 sonnet")).toBe(false);
  });

  test("that a reviewer disputes is recorded on the design", async () => {
    const run = await runDesign({
      rules: [
        {
          on: /^review A r1 /,
          reply: { production: [heavy(7, "the promise of the first operation is ambiguous")] },
        },
        {
          on: /^fix A r1$/,
          reply: {
            resolutions: [{ id: "Ar1-1", resolution: "rejected", evidence: "pointer.src:42" }],
          },
        },
        {
          on: /^review A r3 opus/,
          reply: {
            previous: [{ id: "Ar1-1", state: "rejection-disputed" }],
            production: [
              heavy(7, "the promise of the first operation is ambiguous (rejection disputed)"),
            ],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(
      run.out?.designs?.find((d) => d.letter === "A")?.disputedRejections?.map((d) => d.id),
    ).toEqual(["Ar1-1"]);
  });

  test("left out is asked for in a classify call", async () => {
    const run = await runDesign({
      rules: [
        { on: /^review A r1 /, reply: { production: [heavy(7, "m1"), heavy(8, "m2")] } },
        {
          on: /^fix A r1$/,
          reply: { resolutions: [{ id: "Ar1-1", resolution: "fixed", evidence: "section 3" }] },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.filter((c) => c.label === "fix A r1 classify")).toHaveLength(1);
  });

  test("left out twice leaves the finding unclassified", async () => {
    const run = await runDesign({
      rules: [
        { on: /^review A r1 /, reply: { production: [heavy(7, "m1"), heavy(8, "m2")] } },
        {
          on: /^fix A r1( classify)?$/,
          reply: {
            resolutions: [{ id: "Ar1-1", resolution: "rejected", evidence: "pointer.src:42" }],
          },
        },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.out?.designs?.find((d) => d.letter === "A")?.unclassified?.map((u) => u.id)).toEqual(
      ["Ar1-2"],
    );
  });
});

test("a suggestion starts no review round", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^review B r1 /,
        reply: {
          production: [
            heavy(7, "batch the fixtures to make the suite faster", { kind: "suggestion" }),
          ],
        },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.calls.some((c) => c.label === "review B r2 sonnet")).toBe(false);
});

describe("an applied measurement", () => {
  test("that changes the specification is reviewed in the next round", async () => {
    const run = await runDesign({
      rules: [
        { on: /^review A r1 /, reply: { production: [heavy(3, "a light finding of A")] } },
        { on: /^measure A g3$/, reply: { answered: 1, resultFile: "measure-results.md" } },
        { on: /^apply measure A g3$/, reply: { changed: ["specification"] } },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "apply measure A g3")).toBe(true);
  });

  test("that changes only the test viewpoints owes no review", async () => {
    const run = await runDesign({
      rules: [
        { on: /^review A r1 /, reply: { production: [heavy(3, "a light finding of A")] } },
        { on: /^measure A g3$/, reply: { answered: 1, resultFile: "measure-results.md" } },
        { on: /^apply measure A g3$/, reply: { changed: ["testViewpoints"] } },
      ],
    });
    expectEveryDesignCheck(run);
    expect(run.calls.some((c) => c.label === "apply measure A g3")).toBe(true);
  });
});

test("a helper defined by two designs is decided once and fixed in each", async () => {
  const run = await runDesign({
    rules: [
      {
        on: /^reconcile$/,
        reply: {
          items: [
            {
              name: "scroll helper",
              definedIn: ["A", "B"],
              neededBy: ["C"],
              ownerProposal: "A",
              reason: "A owns scrolling",
            },
          ],
        },
      },
      {
        on: /^decide A 1$/,
        reply: { ...DECIDED, designs: ["A", "B", "C"], decision: "A owns it; B and C cite it" },
      },
    ],
  });
  expectEveryDesignCheck(run);
  expect(run.out?.decisions?.filter((d) => d.kind === "shared")).toHaveLength(1);
});

describe("the model of the reconciler", () => {
  const model = async (args: Parameters<typeof runDesign>[0] extends infer S ? S : never) => {
    const run = await runDesign(args);
    return run.calls.find((c) => c.label === "reconcile")?.opts.model;
  };
  const project = (reconcilerModel: string) => ({
    reconcilerModel,
    askKinds: { design: ["test platform"] },
  });

  test("is sonnet unless the input or the project file says opus", async () => {
    expect(await model({})).toBe("sonnet");
    expect(await model({ args: { project: project("opus") } })).toBe("opus");
  });

  test("is the one of the input when both set it, and a name that is none is passed over", async () => {
    expect(await model({ args: { reconcilerModel: "sonnet", project: project("opus") } })).toBe(
      "sonnet",
    );
    expect(await model({ args: { reconcilerModel: "gpt", project: project("opus") } })).toBe(
      "opus",
    );
  });
});
