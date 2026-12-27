/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The lanes as rows, each unit a small box in the column of its step. */

import type { Canvas } from "../canvas";
import { MARK_WIDTH, WORD_WIDTH } from "../scene";
import type { Scene, Slot } from "../scene";
import { MUTED } from "../theme";
import type { ColorOf } from "../theme";
import { drawGrid, gridOf, sizeOf } from "./grid";
import { columnsFor, selection } from "./links";
import { strokeOf } from "./marks";
import type { Look } from "./marks";

/** The rows that the frame, the header and the lines below it take. */
const AROUND = 10;
/** The cells at each side of the frame that hold a button that moves the graph. */
const SIDE = MARK_WIDTH + 2;

/** The columns that the units stand in, between the names of the lanes and the right button. */
const span = (cols: number, label: number) => ({ from: label + 3 + SIDE, to: cols - SIDE - 1 });

/**
 * The grid of all units. Its units are boxes where the view is high enough for them.
 *
 * @param s - what is drawn
 * @param needs - the links of each unit
 */
export function laneLayout(s: Scene, needs: Map<string, string[]>) {
  const { units } = s.table!;
  const columns = columnsFor(units, needs, s.table!.maxLanes);
  const lines = [...new Set(units.map((u) => u.lane))];
  const label = Math.max(...lines.map((l) => l.length));
  const grid = gridOf(units, columns, {
    isBoxed: lines.length * 3 + AROUND <= s.rows,
    pan: s.pan ?? 0,
    room: span(s.cols, label).to - span(s.cols, label).from,
  });

  return { grid, label, h: sizeOf(grid).h + 2 };
}

export function laneBoard(
  c: Canvas,
  s: Scene,
  layout: ReturnType<typeof laneLayout>,
  looks: (id: string) => Look,
  needs: Map<string, string[]>,
  top: number,
  colorOf: ColorOf,
) {
  const { grid, label, h } = layout;
  const { units } = s.table!;
  const chosen = selection(s.table!, s.selected ?? 0);
  c.box(0, top, c.w, h, grid.pan ? `LANES  ◀ ${grid.pan}` : "LANES", MUTED, false);
  grid.lines.forEach((line, i) =>
    c.put(2, top + 1 + i * grid.height + Math.floor(grid.height / 2), line, colorOf(line)),
  );
  const { from, to } = span(c.w, label);
  c.clip = to;
  drawGrid(c, grid, units, needs, strokeOf(chosen), looks, from, top + 1);
  c.clip = Infinity;
}

/**
 * The places of the buttons of the graph: those that move it at the middle of its frame, only toward
 * the side that has columns out of the view, and those that select a unit above the frame.
 *
 * @param s - what is drawn
 * @param needs - the links of each unit
 * @param top - the row of the frame
 */
export function laneSlots(s: Scene, needs: Map<string, string[]>, top: number): Slot[] {
  const { grid, label, h } = laneLayout(s, needs);
  const { from, to } = span(s.cols, label);
  const row = top + Math.floor(h / 2);
  const slots: Slot[] = [];
  if (grid.pan > 0) slots.push({ row, col: from - SIDE, width: MARK_WIDTH, key: "left" });
  if (from + sizeOf(grid).w > to) slots.push({ row, col: to + 1, width: MARK_WIDTH, key: "right" });
  // the buttons that select a unit stand on the row between the PRs and the frame
  const end = s.cols - 2 - 2 * WORD_WIDTH;
  slots.push({ row: top - 1, col: end, width: WORD_WIDTH, key: "prev" });
  slots.push({ row: top - 1, col: end + WORD_WIDTH, width: WORD_WIDTH, key: "next" });

  return slots;
}
