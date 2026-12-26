// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { draw } from "../../src/view/draw/index.ts";
import type { Scene } from "../../src/view/draw/scene.ts";
import { deriveDesign, parseDesignTable } from "../../src/view/round/design.ts";
import type { Row } from "../../src/view/round/journal.ts";

const table = parseDesignTable(
  JSON.stringify({
    version: "v0.0.40",
    designs: [
      { letter: "A", file: "A-one.md", model: "opus" },
      { letter: "C", file: "C-two.md", model: "sonnet" },
      { letter: "F", file: "F-three.md", model: "sonnet" },
    ],
    units: [],
  }),
);
let n = 0;
const call = (label: string, phase: string, isOpen = false): Row[] => {
  const key = `k${n++}`;
  const started = { type: "started", key, label, phase };

  return isOpen ? [started] : [started, { type: "result", key }];
};
const rows = (...calls: Row[][]) => calls.flat();

describe("a design round read from its journal", () => {
  test("puts each design at its latest call, running while the call is open", () => {
    const view = deriveDesign(
      table,
      rows(
        call("write A opus", "Write"),
        call("write C sonnet", "Write"),
        call("write F sonnet", "Write", true),
        call("measure A g1", "Measure", true),
      ),
    );
    const by = Object.fromEntries(view.designs.map((d) => [d.letter, d]));
    expect(by["A"]).toMatchObject({ stage: "measure", state: "run" });
    expect(by["C"]).toMatchObject({ stage: "write", state: "wait", written: true });
    expect(by["F"]).toMatchObject({ stage: "write", state: "run", written: false });
  });

  test("counts the passes of the measurement and the rounds of the review", () => {
    const view = deriveDesign(
      table,
      rows(
        call("write A opus", "Write"),
        call("measure A g1", "Measure"),
        call("measure A g2", "Measure"),
        call("reconcile", "Reconcile"),
        call("review A r1 sonnet", "Review"),
        call("fix A r1", "Fix"),
        call("review A r2 opus", "Review", true),
      ),
    );
    const a = view.designs.find((d) => d.letter === "A")!;
    expect(a).toMatchObject({ stage: "review", state: "run", passes: 2, round: 2 });
    expect(a.detail).toBe("r2 opus");
  });

  test("tracks the stages that stand for all the designs", () => {
    const early = deriveDesign(table, rows(call("write A opus", "Write", true)));
    expect(early.steps).toEqual({ reconcile: "todo", units: "todo", whole: "todo" });
    const late = deriveDesign(
      table,
      rows(call("reconcile", "Reconcile"), call("write U", "Units", true)),
    );
    expect(late.steps).toEqual({ reconcile: "done", units: "run", whole: "todo" });
    expect(late.now).toBe(5);
  });

  test("lists the decisions and the advice under way", () => {
    const view = deriveDesign(
      table,
      rows(call("ask C 1", "Advise", true), call("decide C 0", "Decide", true)),
    );
    expect(view.sides.map((s) => [s.kind, s.who])).toEqual([
      ["decide", "C"],
      ["decide", "C"],
    ]);
  });
});

const scene = (more: Partial<Scene>): Scene => {
  const view = deriveDesign(
    table,
    rows(
      call("write A opus", "Write"),
      call("write C sonnet", "Write"),
      call("write F sonnet", "Write"),
      call("measure A g1", "Measure"),
      call("reconcile", "Reconcile"),
      call("review C r1 sonnet", "Review", true),
    ),
  );

  return {
    view: {
      version: "v",
      total: 0,
      done: [],
      tokens: [],
      queue: [],
      waiting: [],
      doneByLane: [],
      sides: [],
      prs: [],
    },
    designs: view,
    screen: "flow",
    cols: 150,
    rows: 40,
    frame: 1,
    isAnimated: false,
    elapsed: "0:01",
    pulses: [],
    fresh: new Map(),
    age: new Map(),
    titles: new Map(),
    ...more,
  };
};
const textOf = (more: Partial<Scene>) =>
  draw(scene(more))
    .map((r) => r.map((x) => x.text).join(""))
    .join("\n");

describe("the screens of a design round", () => {
  test("the flow has a box for each stage, with the designs in them", () => {
    const text = textOf({});
    for (const name of ["WRITE", "MEASURE", "RECONCILE", "REVIEW", "FIX", "UNITS", "WHOLE REVIEW"])
      expect(text).toContain(name);
    expect(text).toContain("DESIGN");
    expect(text).toMatch(/C\s+r1 sonnet/);
  });

  test("the table has a row for each design, with the marks of its stages", () => {
    const text = textOf({ screen: "designs" });
    expect(text).toContain("DESIGNS");
    for (const row of ["│ A ", "│ C ", "│ F "]) expect(text).toContain(row);
    expect(text).toContain("A-one.md");
    const a = text.split("\n").find((l) => l.startsWith("│ A "))!;
    expect(a).toContain("✔");
  });
});
