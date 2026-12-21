/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Units on a grid: a row for each line, a column for each step of the links. */

import type { Unit } from "../../round/types";
import type { Canvas, Point } from "../canvas";
import type { Look } from "./marks";
import { Wires } from "./wires";

/** The fewest and most cells between two columns, where the links turn. */
export const MIN_GAP = 4;
const MAX_GAP = 14;

/** How a link is drawn. */
export type Stroke = { color: string; rank: number };

export type Grid = {
  lines: string[];
  columns: Map<string, number>;
  /** Whether each unit is a small box of three rows, or one row. */
  isBoxed: boolean;
  /** The width and height of one unit. */
  width: number;
  height: number;
  /** The columns left of the view. */
  pan: number;
  /** The cells between two columns. */
  gap: number;
};

export function gridOf(
  units: Unit[],
  columns: Map<string, number>,
  { isBoxed, pan = 0, room = 0 }: { isBoxed: boolean; pan?: number; room?: number },
): Grid {
  const label = Math.max(...units.map((u) => u.id.length + 1));
  const width = isBoxed ? label + 4 : label;
  const count = Math.max(0, ...columns.values()) + 1;
  // the columns spread over the room that the view has for them
  const spread = count > 1 ? Math.floor((room - count * width) / (count - 1)) : MIN_GAP;

  return {
    lines: [...new Set(units.map((u) => u.lane))],
    columns,
    isBoxed,
    width,
    height: isBoxed ? 3 : 1,
    pan,
    gap: Math.max(MIN_GAP, Math.min(MAX_GAP, spread)),
  };
}

/** The cells that the grid takes. */
export function sizeOf(g: Grid) {
  const count = Math.max(0, ...g.columns.values()) + 1 - g.pan;

  return { w: Math.max(0, count * (g.width + g.gap) - g.gap), h: g.lines.length * g.height };
}

/** The left end of a unit and the row its links leave and reach, or null when it is out of view. */
function placeOf(g: Grid, u: Unit, x: number, y: number) {
  const column = g.columns.get(u.id)! - g.pan;
  if (column < 0) return null;
  const top = y + g.lines.indexOf(u.lane) * g.height;

  return { x: x + column * (g.width + g.gap), top, mid: top + Math.floor(g.height / 2) };
}

/** The path from the unit of a need to the unit that follows it. */
function route(g: Grid, from: { x: number; mid: number }, to: { x: number; mid: number }) {
  const start = from.x + g.width;
  // links from different rows turn in columns of their own where the gap has room for them
  const turns = Math.max(1, Math.floor((g.gap - 2) / 2));
  const turn = to.x - 2 - (Math.floor(from.mid / g.height) % turns) * 2;
  const path: Point[] =
    from.mid === to.mid
      ? [
          [start, from.mid],
          [to.x - 1, to.mid],
        ]
      : [
          [start, from.mid],
          [turn, from.mid],
          [turn, to.mid],
          [to.x - 1, to.mid],
        ];

  return path;
}

/**
 * Draws the links and then the units, so a unit stays whole where a link passes behind it.
 *
 * @param c - the grid of characters
 * @param g - the grid of units
 * @param units - the units of the grid
 * @param links - the units that each one follows
 * @param strokeOf - how the link from a need to a unit is drawn
 * @param looks - how each unit looks
 * @param x - the left end
 * @param y - the top row
 */
export function drawGrid(
  c: Canvas,
  g: Grid,
  units: Unit[],
  links: Map<string, string[]>,
  strokeOf: (need: Unit, unit: Unit) => Stroke,
  looks: (id: string) => Look,
  x: number,
  y: number,
) {
  const byId = new Map(units.map((u) => [u.id, u]));
  const wires = new Wires();
  for (const u of units) {
    const to = placeOf(g, u, x, y);
    if (!to) continue;
    for (const id of links.get(u.id) ?? []) {
      const need = byId.get(id);
      const from = need && placeOf(g, need, x, y);
      if (!from) continue;
      const { color, rank } = strokeOf(need, u);
      wires.add(route(g, from, to), color, rank);
    }
  }
  wires.drawOn(c);
  for (const u of units) {
    const at = placeOf(g, u, x, y);
    if (!at) continue;
    const look = looks(u.id);
    if (g.isBoxed) {
      c.put(at.x, at.top, `╭${"─".repeat(g.width - 2)}╮`, look.color, look.bold);
      c.put(at.x, at.mid, "│", look.color, look.bold);
      c.put(at.x + 1, at.mid, ` ${look.text}`.padEnd(g.width - 2), look.color, look.bold);
      c.put(at.x + g.width - 1, at.mid, "│", look.color, look.bold);
      c.put(at.x, at.top + 2, `╰${"─".repeat(g.width - 2)}╯`, look.color, look.bold);
    } else c.put(at.x, at.mid, look.text, look.color, look.bold);
  }
}
