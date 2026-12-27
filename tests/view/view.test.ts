// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { draw, frameOf, headline } from "../../src/view/draw/index.ts";
import type { Scene } from "../../src/view/draw/scene.ts";
import { demoJournal } from "../../src/view/round/demo.ts";
import { derive } from "../../src/view/round/derive.ts";
import { parseJournal, readTail, utf8Length } from "../../src/view/round/journal.ts";
import type { Tail } from "../../src/view/round/journal.ts";
import { parseTable, withPlan } from "../../src/view/round/table.ts";
import type { Table } from "../../src/view/round/types.ts";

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
      { lane: "WA", unit: "A-1", stage: "review", state: "run", round: 2 },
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

describe("a lane that no agent of a stage works for", () => {
  const tokenOf = (...lines: string[]) => derive(table, parseJournal(lines.join("\n"))).tokens[0];

  test("moves to the implementer while its lane is checked", () => {
    const want = { state: "move", from: "queue", stage: "implement" };
    expect(tokenOf(started("1", "history A-1"))).toMatchObject(want);
    expect(tokenOf(started("1", "head A-1"), result("1"))).toMatchObject(want);
  });

  test("moves on to the next stage once its stage has one only", () => {
    const built = [started("1", "impl A-1"), result("1")];
    expect(tokenOf(...built)).toMatchObject({ state: "move", from: "implement", stage: "commit" });
    const committed = [...built, started("2", "commit A-1"), result("2")];
    expect(tokenOf(...committed)).toMatchObject({ state: "move", from: "commit", stage: "review" });
  });

  test("waits where it is for a decision, or where the next stage is open", () => {
    const built = [started("1", "impl A-1"), result("1"), started("2", "decide A-1 0")];
    expect(tokenOf(...built)).toMatchObject({ state: "wait", stage: "implement", wait: "decide" });
    const reviewed = [started("1", "review A-1 sonnet 1"), result("1")];
    expect(tokenOf(...reviewed)).toMatchObject({ state: "wait", stage: "review" });
  });

  test("is drawn on the arrow, and a box counts the agents that run in it", () => {
    const moving = derive(table, parseJournal(started("1", "history A-1")));
    const arrow = textOf(draw(scene(moving, 147, 40)));
    // the dot alone: a name would not fit on the arrow
    expect(arrow.join("\n")).toContain("●");
    expect(arrow.join("\n")).not.toContain("●WA");
    expect(arrow.join("\n")).not.toContain("running");
    const running = derive(table, parseJournal(started("1", "impl A-1")));
    expect(textOf(draw(scene(running, 147, 40))).join("\n")).toContain("IMPLEMENT · 1 running");
  });
});

describe("many lanes on one arrow", () => {
  test("keep their distance and pass one after another", () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const many: Table = {
      ...table,
      units: ids.map((n) => ({ id: `U-${n}`, lane: `W${n}`, needs: [], title: "" })),
      prs: [],
    };
    const view = derive(
      many,
      parseJournal(ids.map((n) => started(`${n}`, `history U-${n}`)).join("\n")),
    );
    for (const frame of [0, 4, 9]) {
      const text = textOf(draw({ ...scene(view, 147, 40), frame })).join("\n");
      expect(text).toContain("●");
      expect(text).not.toContain("●●");
    }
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

describe("a plan that the round changed", () => {
  const was: Table = {
    version: "v",
    units: [
      { id: "A-9", lane: "WA", needs: [], title: "nine" },
      { id: "A-10", lane: "WA", needs: ["A-9"], title: "ten" },
      { id: "A-11", lane: "WA", needs: ["A-10"], title: "eleven" },
    ],
    prs: [{ id: "PR1", units: ["A-9", "A-10", "A-11"] }],
    done: ["A-9"],
    donePrs: [],
    maxLanes: 8,
  };
  const live = JSON.stringify({
    version: "v",
    prs: [{ id: "PR1", units: ["A-9", "A-10-1", "A-10-2", "A-11"] }],
    units: [
      { id: "A-9", lane: "WA", needs: [], title: "nine" },
      { id: "A-10-1", lane: "WA", needs: ["A-9"], title: "ten, first part" },
      { id: "A-10-2", lane: "WA", needs: ["A-10-1"], title: "ten, second part" },
      { id: "A-11", lane: "WA", needs: ["A-10-1", "A-10-2"], title: "eleven" },
    ],
  });

  test("replaces the units and keeps what the view knows of the run", () => {
    const next = withPlan(was, live);
    expect(next.units.map((u) => u.id)).toEqual(["A-9", "A-10-1", "A-10-2", "A-11"]);
    expect(next.prs[0]!.units).toEqual(["A-9", "A-10-1", "A-10-2", "A-11"]);
    expect(next.done).toEqual(["A-9"]);
    expect(next.maxLanes).toBe(8);
  });

  test("shows each part as a unit of its own, from the names the journal gives it", () => {
    const next = withPlan(was, live);
    const rows = parseJournal(
      [{ type: "started", key: "1", label: "impl A-10-1" }]
        .map((r) => JSON.stringify(r))
        .join("\n"),
    );
    const view = derive(next, rows);
    expect(view.tokens.map((t) => [t.lane, t.unit])).toEqual([["WA", "A-10-1"]]);
    expect(view.total).toBe(4);
  });
});
