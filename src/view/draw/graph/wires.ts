/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * The lines of a graph. Each cell keeps the directions that lines take out of it, so lines that
 * join make a tee, and only lines that pass each other make a cross.
 */

import type { Canvas, Point } from "../canvas";

const [UP, RIGHT, DOWN, LEFT] = [1, 2, 4, 8];
/** The character of each set of directions. */
const GLYPHS = " │─╰││╭├─╯─┴╮┤┬┼";

type Wire = { mask: number; color: string; rank: number; isHead: boolean; point: Point };

/** The direction from a cell to the next one of a path. */
const toward = ([x, y]: Point, [nx, ny]: Point) =>
  nx > x ? RIGHT : nx < x ? LEFT : ny > y ? DOWN : UP;

/** Every cell of a path of straight legs. */
function cellsOf(points: Point[]) {
  const cells: Point[] = [points[0]!];
  for (const [tx, ty] of points.slice(1)) {
    let [x, y] = cells.at(-1)!;
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x);
      y += Math.sign(ty - y);
      cells.push([x, y]);
    }
  }

  return cells;
}

export class Wires {
  private cells = new Map<string, Wire>();

  /**
   * Adds a path that ends in an arrow head.
   *
   * @param points - the corners of the path
   * @param color - the colour of the line
   * @param rank - the line of the higher rank gives a shared cell its colour
   */
  add(points: Point[], color: string, rank: number) {
    const cells = cellsOf(points);
    cells.forEach((point, i) => {
      const before = cells[i - 1];
      const after = cells[i + 1];
      // the path runs on into its first cell from the left, as it leaves a unit there
      const mask = (before ? toward(point, before) : LEFT) | (after ? toward(point, after) : 0);
      const key = point.join();
      const wire = this.cells.get(key) ?? { mask: 0, color, rank, isHead: false, point };
      wire.mask |= mask;
      wire.isHead ||= !after;
      if (rank >= wire.rank) Object.assign(wire, { color, rank });
      this.cells.set(key, wire);
    });
  }

  drawOn(c: Canvas) {
    for (const { mask, color, isHead, point } of this.cells.values())
      c.put(point[0], point[1], isHead ? "▶" : GLYPHS[mask]!, color);
  }
}
