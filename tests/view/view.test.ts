// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { demoJournal } from "../../src/view/demo.ts";
import { draw, frameOf, headline } from "../../src/view/draw.ts";
import type { Scene } from "../../src/view/draw.ts";
import { readTail, utf8Length } from "../../src/view/journal.ts";
import type { Tail } from "../../src/view/journal.ts";
import { derive, parseJournal, parseTable } from "../../src/view/model.ts";
import type { Table } from "../../src/view/model.ts";

const table: Table = {
  version: "v",
  units: [
    { id: "A-1", lane: "WA", needs: [], title: "one" },
    { id: "B-1", lane: "WB", needs: ["A-1"], title: "two" },
  ],
  prs: [{ id: "PR1", units: ["A-1", "B-1"] }],
  done: [],
  donePrs: [],
};
const started = (key: string, label: string) => JSON.stringify({ type: "started", key, label });
const result = (key: string) => JSON.stringify({ type: "result", key });
const scene = (view: Scene["view"], cols: number, rows: number): Scene => ({
  view,
  cols,
  rows,
  frame: 3,
  isAnimated: true,
  elapsed: "4:38",
  pulses: [],
  fresh: new Map(),
  age: new Map(),
  titles: new Map(),
});
const textOf = (lines: ReturnType<typeof draw>) => lines.map((r) => r.map((x) => x.text).join(""));

describe("what the view reads from a journal", () => {
  test("a lane stands on the state of its running agent, the other one waits", () => {
    const lines = [
      started("1", "impl A-1"),
      result("1"),
      started("2", "review A-1 sonnet 2"),
      '{"ty',
    ];
    const view = derive(table, parseJournal(lines.join("\n")));
    expect(view.tokens).toEqual([
      { lane: "WA", unit: "A-1", stage: "review", active: true, round: 2 },
    ]);
    expect(view.waiting).toEqual([{ lane: "WB", unit: "B-1", on: ["A-1"] }]);
  });

  test("a recorded unit is done and its lane leaves the loop", () => {
    const view = derive(table, parseJournal([started("1", "record A-1"), result("1")].join("\n")));
    expect(view.done).toEqual(["A-1"]);
    expect(view.tokens).toEqual([]);
    expect(view.queue).toEqual([{ lane: "WB", unit: "B-1" }]);
  });

  test("the units of the input object, its forks and what an earlier run finished", () => {
    const read = parseTable(
      JSON.stringify({
        version: "v1",
        units: [{ id: "A-1", lane: "WA", branch: "x" }],
        prs: [{ id: "PR1", units: ["A-1"] }],
        done: { "A-1": {} },
      }),
    );
    expect(read.units[0]!.lane).toBe("WA+x");
    expect(read.done).toEqual(["A-1"]);
  });
});

describe("a journal that grows", () => {
  test("is read by whole lines, from where the last read ended", async () => {
    let file = `${started("1", "impl A-1 é✔")}\n{"type":"res`;
    const read = async (offset: number, length: number) =>
      new TextDecoder().decode(new TextEncoder().encode(file).slice(offset, offset + length));
    const tail: Tail = { offset: 0, rows: [] };
    await readTail(read, tail, 100);
    expect(tail.rows.length).toBe(1);
    expect(tail.offset).toBe(utf8Length(file.slice(0, file.indexOf("\n") + 1)));
    file = `${started("1", "impl A-1 é✔")}\n${result("1")}\n${result("2")}\n${result("3")}\n`;
    await readTail(read, tail, 40);
    expect(tail.rows.at(-1)).toEqual({ type: "result", key: "3" });
    expect(tail.offset).toBe(new TextEncoder().encode(file).length);
  });
});

describe("the drawing", () => {
  const done = () => derive(table, demoJournal(table, 200));

  test("of a finished demo keeps to the width, with the side tracks right under the boxes", () => {
    const view = done();
    expect(view.done).toEqual(["A-1", "B-1"]);
    expect(view.prs[0]!.state).toBe("done");
    const text = textOf(draw(scene(view, 140, 44)));
    expect(text.length).toBeLessThanOrEqual(44);
    for (const line of text) expect(Array.from(line).length).toBe(140);
    const side = text.findIndex((l) => l.startsWith(" DECIDE"));
    expect(text[side - 1]).toContain("╰");
    expect(text[side + 2]).toStartWith(" PR STAGE");
  });

  test("as low as the band still shows the diagram and the size it is given", () => {
    const view = derive(table, demoJournal(table, 3));
    const text = textOf(draw({ ...scene(view, 147, 26), note: "147x37" })).join("\n");
    expect(text).toContain("CHECKS");
    expect(text).toContain("PR STAGE");
    expect(text).toContain("147x37");
  });

  test("of the compact line shows the progress and nothing of the diagram", () => {
    const text = headline(scene(done(), 120, 1))
      .map((r) => r.text)
      .join("");
    expect(text).toContain("2/2 units");
    expect(text).toContain("elapsed 4:38");
    expect(text).not.toContain("PR1");
  });

  test("in a square has half as many rows as columns, within the pane", () => {
    expect(frameOf(120, 80, true)).toEqual({ cols: 120, rows: 60 });
    expect(frameOf(200, 40, true)).toEqual({ cols: 100, rows: 40 });
    expect(frameOf(200, 40, false)).toEqual({ cols: 200, rows: 40 });
  });
});
