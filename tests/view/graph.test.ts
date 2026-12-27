// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { Canvas } from "../../src/view/draw/canvas.ts";
import { columnsOf, directNeeds, unitOrder } from "../../src/view/draw/graph/links.ts";
import { laneStarts } from "../../src/view/draw/graph/queue.ts";
import { Wires } from "../../src/view/draw/graph/wires.ts";
import { draw, slotsOf } from "../../src/view/draw/index.ts";
import type { Scene } from "../../src/view/draw/scene.ts";
import { derive } from "../../src/view/round/derive.ts";
import { parseJournal } from "../../src/view/round/journal.ts";
import type { Table, Unit } from "../../src/view/round/types.ts";

const unit = (id: string, lane: string, needs: string[] = []) => ({ id, lane, needs, title: id });
const table: Table = {
  version: "v",
  units: [
    unit("A-1", "WA"),
    unit("A-2", "WA"),
    unit("A-3", "WA", ["A-1"]),
    unit("B-1", "WB", ["A-1"]),
    unit("C-1", "WC", ["A-3", "B-1", "A-1"]),
  ],
  prs: [
    { id: "PR1", units: ["A-1", "A-2", "A-3"] },
    { id: "PR2", units: ["B-1", "C-1"] },
  ],
  done: [],
  donePrs: [],
};
const view = derive(
  table,
  parseJournal(
    [
      { type: "started", key: "1", label: "record A-1" },
      { type: "result", key: "1" },
      { type: "started", key: "2", label: "impl A-2" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n"),
  ),
);
const scene = (more: Partial<Scene>): Scene => ({
  view,
  table,
  screen: "flow",
  selected: 0,
  pan: 0,
  cols: 150,
  rows: 60,
  frame: 1,
  isAnimated: false,
  elapsed: "0:01",
  pulses: [],
  fresh: new Map(),
  age: new Map(),
  titles: new Map(),
  ...more,
});
const textOf = (more: Partial<Scene>) =>
  draw(scene(more))
    .map((r) => r.map((x) => x.text).join(""))
    .join("\n");

describe("the links between the units", () => {
  test("leave out a need that another need brings, and follow the units of one line", () => {
    const needs = directNeeds(table.units);
    expect(needs.get("A-2")).toEqual(["A-1"]);
    expect(needs.get("A-3")).toEqual(["A-2"]);
    expect(needs.get("C-1")).toEqual(["A-3", "B-1"]);
  });

  test("give each unit a column after those it needs", () => {
    const columns = columnsOf(table.units, directNeeds(table.units));
    expect(Object.fromEntries(columns)).toEqual({
      "A-1": 0,
      "A-2": 1,
      "A-3": 2,
      "B-1": 1,
      "C-1": 3,
    });
  });

  test("order the units left to right, then by their lines, to step through", () => {
    expect(unitOrder(table)).toEqual(["A-1", "A-2", "B-1", "A-3", "C-1"]);
  });
});

describe("the graph screens", () => {
  test("the lane screen has a small box for each unit, on the row of its line", () => {
    const rows = textOf({ screen: "lane" }).split("\n");
    const row = rows.find((l) => l.includes("✔A-1"))!;
    expect(row).toContain("WA");
    expect(row).toContain("●A-2");
    expect(rows.some((l) => l.includes("╭"))).toBe(true);
  });

  test("a low view takes one row for each line", () => {
    const rows = textOf({ screen: "lane", rows: 14 }).split("\n");
    expect(rows.length).toBeLessThanOrEqual(14);
    expect(rows.join("\n")).toContain("·C-1");
  });

  test("say what the selected unit needs and what it unblocks", () => {
    const text = textOf({ screen: "lane", selected: 3 });
    expect(text).toContain("selected A-3");
    expect(text).toMatch(/needs .*A-2/);
    expect(text).toMatch(/unblocks .*C-1/);
  });
});

describe("the wires of the graph", () => {
  const picture = (w: Wires) => {
    const c = new Canvas(7, 5);
    w.drawOn(c);
    return c.runs().map((r) => r.map((x) => x.text).join(""));
  };

  test("tell a join from a crossing", () => {
    const joined = new Wires();
    joined.add(
      [
        [0, 2],
        [6, 2],
      ],
      "a",
      0,
    );
    joined.add(
      [
        [0, 0],
        [3, 0],
        [3, 2],
        [6, 2],
      ],
      "a",
      0,
    );
    expect(picture(joined)[2]).toBe("───┴──▶");
    const crossed = new Wires();
    crossed.add(
      [
        [0, 2],
        [6, 2],
      ],
      "a",
      0,
    );
    crossed.add(
      [
        [3, 0],
        [3, 4],
        [6, 4],
      ],
      "a",
      0,
    );
    expect(picture(crossed)[2]).toBe("───┼──▶");
  });

  test("keep the colour of the wire of the higher rank where two share a cell", () => {
    const w = new Wires();
    w.add(
      [
        [0, 0],
        [6, 0],
      ],
      "bright",
      2,
    );
    w.add(
      [
        [0, 0],
        [6, 0],
      ],
      "dim",
      0,
    );
    const c = new Canvas(7, 1);
    w.drawOn(c);
    expect(c.runs()[0]!.map((r) => r.color)).toEqual(["bright"]);
  });
});

describe("the width of the graphs", () => {
  test("the columns of the lane screen spread over a wide view", () => {
    const row = textOf({ screen: "lane", cols: 150 })
      .split("\n")
      .find((l) => l.includes("✔A-1"))!;
    // a column of three letters and its box takes 8 cells, and the gap grows up to 14
    expect(row.indexOf("A-2") - row.indexOf("A-1")).toBe(22);
  });

  test("the lines across lanes show without a selection on them", () => {
    // B-1 follows A-1 of another lane: with C-1 selected the line is still drawn
    const rows = textOf({ screen: "lane", selected: 4 }).split("\n");
    const b1 = rows.find((l) => l.includes("B-1"))!;
    expect(b1.slice(0, b1.indexOf("·B-1"))).toContain("▶");
  });
});

describe("the PR screen", () => {
  test("has a box for each PR with its progress, its stages and its units", () => {
    const text = textOf({ screen: "pr" });
    expect(text).toContain("PR1");
    expect(text).toContain("1/3 units");
    expect(text).toContain("0/2 units");
    for (const step of ["units", "integrate", "review", "fix", "checks", "ready"])
      expect(text).toContain(step);
    expect(text).toContain("✔A-1");
    expect(text).toContain("●A-2 implement");
  });

  test("leaves no hole in the top line of a box", () => {
    const top = textOf({ screen: "pr" })
      .split("\n")
      .find((l) => l.startsWith("╭"))!;
    expect(top.slice(top.indexOf("PR1") + 6)).toMatch(/^─+╮$/);
  });

  test("says what a PR that nothing works on waits for", () => {
    expect(textOf({ screen: "pr" })).toContain("waits for A-3 (PR1)");
  });

  test("names the stage that a PR is in", () => {
    const rows = ["integrate PR1", "review PR1 opus 1"].map((label, i) =>
      JSON.stringify({ type: "started", key: `${i}`, label }),
    );
    const staged = derive(table, parseJournal(rows.join("\n")));
    expect(textOf({ screen: "pr", view: staged })).toContain("REVIEW");
  });

  test("is one framed table with the lines of the stages where the boxes do not fit", () => {
    const rows = textOf({ screen: "pr", rows: 15 }).split("\n");
    expect(rows.length).toBeLessThanOrEqual(15);
    expect(rows.join("\n")).toContain("PULL REQUESTS");
    const head = rows.find((l) => l.includes("integrate") && l.startsWith("│"))!;
    const pr1 = rows.find((l) => l.startsWith("│ PR1"))!;
    expect(pr1).toContain("┄");
    expect(pr1).toContain("1/3");
    // the marks of a row stand under the names of the stages
    expect(pr1.indexOf("● UNITS")).toBe(head.indexOf("units"));
    // a second line for each PR, with its units, where there is room
    expect(rows.join("\n")).toContain("●A-2");
  });

  test("leaves little room at the right of the table, for a longer bar of the units", () => {
    for (const cols of [120, 178]) {
      const rows = textOf({ screen: "pr", cols, rows: 15 }).split("\n");
      const pr1 = rows.find((l) => l.startsWith("│ PR1"))!;
      const text = pr1.slice(0, -1);
      expect(text.length - text.trimEnd().length).toBeLessThanOrEqual(8);
    }
    const wide = textOf({ screen: "pr", cols: 178, rows: 15 })
      .split("\n")
      .find((l) => l.startsWith("│ PR1"))!;
    expect(wide.match(/[█░]+/)![0].length).toBeGreaterThan(30);
  });

  test("leaves a cell between READY and the frame, as a PR is at its last stage", () => {
    const last = derive(
      table,
      parseJournal(JSON.stringify({ type: "started", key: "1", label: "point PR1 after" })),
    );
    for (const cols of [110, 178]) {
      const pr1 = textOf({ screen: "pr", view: last, cols, rows: 15 })
        .split("\n")
        .find((l) => l.startsWith("│ PR1"))!;
      expect(pr1).toMatch(/READY +│$/);
      expect(pr1).not.toMatch(/READY│$/);
    }
  });

  test("keeps the lines of the stages down to one row for each PR", () => {
    const rows = textOf({ screen: "pr", rows: 12 }).split("\n");
    expect(rows.length).toBeLessThanOrEqual(12);
    expect(rows.filter((l) => /^│ PR\d /.test(l) && l.includes("┄"))).toHaveLength(2);
    expect(rows.join("\n")).not.toContain("●A-2");
  });
});

describe("the buttons that move the lane graph", () => {
  // a chain long enough to be wider than the view
  const ids = Array.from({ length: 16 }, (_, n) => `U-${n + 1}`);
  const long: Table = { ...table, units: ids.map((id) => unit(id, "WA")), prs: [] };
  const wide = derive(long, []);
  const at = (more: Partial<Scene>) =>
    slotsOf(scene({ table: long, view: wide, screen: "lane", cols: 100, ...more }));

  test("stand at the sides of the frame, only toward the columns that are hidden", () => {
    const sides = (more: Partial<Scene>) =>
      at(more)
        .filter((x) => x.key === "left" || x.key === "right")
        .map((x) => x.key);
    expect(sides({})).toEqual(["right"]);
    expect(sides({ pan: 3 })).toEqual(["left", "right"]);
    expect(sides({ pan: 15 })).toEqual(["left"]);
    expect(slotsOf(scene({ screen: "lane", cols: 150 })).map((x) => x.key)).toEqual([
      "prev",
      "next",
    ]);
    expect(slotsOf(scene({ screen: "flow" }))).toEqual([]);
    expect(slotsOf(scene({ screen: "pr" }))).toEqual([]);
  });

  test("the buttons that select a unit stand on the row under the PRs, right of the screen", () => {
    const chosen = at({}).filter((x) => x.key === "prev" || x.key === "next");
    expect(chosen.map((x) => [x.key, x.row])).toEqual([
      ["prev", 2],
      ["next", 2],
    ]);
    expect(chosen[1]!.col + chosen[1]!.width).toBeLessThanOrEqual(99);
  });

  test("have their cells left blank, inside a frame that stays whole", () => {
    const more = { table: long, view: wide, screen: "lane" as const, cols: 100, pan: 3 };
    const rows = textOf(more).split("\n");
    for (const slot of at({ pan: 3 }))
      expect(rows[slot.row]!.slice(slot.col, slot.col + slot.width).trim()).toBe("");
    for (const line of rows.filter((l) => l.startsWith("│"))) expect(line[99]).toBe("│");
  });
});

describe("a fork line of a lane", () => {
  const fork: Unit[] = [
    unit("A-1", "WA"),
    unit("A-2", "WA", ["A-1"]),
    unit("A-3", "WA", ["A-2"]),
    unit("A-6", "WA+keys"),
    unit("A-7", "WA+keys", ["A-6"]),
    unit("A-8", "WA", ["A-3", "A-7"]),
  ];

  test("starts after the unit before the fork in its lane, as the round starts it", () => {
    const needs = directNeeds(fork);
    expect(needs.get("A-6")).toEqual(["A-3"]);
    const columns = columnsOf(fork, needs);
    expect(columns.get("A-6")).toBe(columns.get("A-3")! + 1);
    expect(columns.get("A-7")).toBe(columns.get("A-6")! + 1);
  });

  test("is joined through its last unit, which brings the unit before the fork", () => {
    expect(directNeeds(fork).get("A-8")).toEqual(["A-7"]);
  });
});

describe("the lane queue", () => {
  const wide: Unit[] = [
    unit("A-1", "WA"),
    unit("A-2", "WA", ["A-1"]),
    unit("A-3", "WA", ["A-2"]),
    unit("B-1", "WB"),
    unit("B-2", "WB", ["B-1"]),
    unit("C-1", "WC"),
    unit("D-1", "WD"),
  ];

  test("starts as many lanes at once as the limit says, and the others when a lane ends", () => {
    const needs = directNeeds(wide);
    const starts = laneStarts(wide, needs, 2);
    // the longest lanes go first, then the order of the plan: WA and WB start, WC after WB ends
    expect(starts.get("WA")).toBe(0);
    expect(starts.get("WB")).toBe(0);
    expect(starts.get("WC")).toBe(2);
    expect(starts.get("WD")).toBe(3);
  });

  test("puts a lane that waits for a place to the right of the units that start first", () => {
    const needs = directNeeds(wide);
    const columns = columnsOf(wide, needs, laneStarts(wide, needs, 2));
    expect(columns.get("A-1")).toBe(0);
    expect(columns.get("B-1")).toBe(0);
    expect(columns.get("C-1")).toBeGreaterThan(0);
    expect(columns.get("D-1")).toBeGreaterThan(columns.get("C-1")!);
  });

  test("starts every lane at once when the limit is as large as the plan", () => {
    const needs = directNeeds(wide);
    const columns = columnsOf(wide, needs, laneStarts(wide, needs, 16));
    expect(["A-1", "B-1", "C-1", "D-1"].map((id) => columns.get(id))).toEqual([0, 0, 0, 0]);
  });

  test("lets a unit that comes after another stand to its right", () => {
    const after: Unit[] = [unit("A-1", "WA"), { ...unit("B-1", "WB"), after: ["A-1"] }];
    const columns = columnsOf(after, directNeeds(after));
    expect(columns.get("B-1")).toBe(1);
  });
});
