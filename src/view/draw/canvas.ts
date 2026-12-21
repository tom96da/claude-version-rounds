/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** A grid of characters to draw on. */

import type { Run } from "./scene";
import { HOT } from "./theme";

type Cell = { ch: string; color?: string; bold?: boolean };
export type Point = [number, number];

export class Canvas {
  cells: Cell[][];
  /** Nothing is put at or right of this column, to keep what stands there. */
  clip = Infinity;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: " " })));
  }
  put(x: number, y: number, text: string, color?: string, bold?: boolean) {
    const row = this.cells[y];
    if (!row) return x;
    for (const ch of text) {
      if (x >= 0 && x < Math.min(this.w, this.clip)) row[x] = { ch, color, bold };
      x++;
    }

    return x;
  }
  box(x: number, y: number, w: number, h: number, title: string, color: string, bold: boolean) {
    this.put(x, y, `╭${"─".repeat(w - 2)}╮`, color, bold);
    for (let i = 1; i < h - 1; i++) {
      this.put(x, y + i, "│", color, bold);
      this.put(x + w - 1, y + i, "│", color, bold);
    }
    this.put(x, y + h - 1, `╰${"─".repeat(w - 2)}╯`, color, bold);
    if (title)
      this.put(
        x + Math.max(2, Math.floor((w - title.length - 2) / 2)),
        y,
        ` ${title} `,
        bold ? HOT : color,
        true,
      );
  }
  /** Draws a path of straight legs with an arrow head, and returns its cells in order. */
  path(points: Point[], color: string): Point[] {
    const out: Point[] = [];
    for (let i = 1; i < points.length; i++) {
      let [x, y] = points[i - 1]!;
      const [tx, ty] = points[i]!;
      const dx = Math.sign(tx - x);
      const dy = Math.sign(ty - y);
      while (x !== tx || y !== ty) {
        out.push([x, y]);
        x += dx;
        y += dy;
      }
    }
    out.push(points.at(-1)!);
    out.forEach(([x, y], i) => {
      const [px, py] = out[i - 1] ?? [x, y];
      const [nx, ny] = out[i + 1] ?? [x, y];
      const h = px !== x || nx !== x;
      const v = py !== y || ny !== y;
      let ch = v && !h ? "│" : "─";
      if (h && v) {
        const left = px < x || nx < x;
        const up = py < y || ny < y;
        ch = up ? (left ? "╯" : "╰") : left ? "╮" : "╭";
      }
      if (i === out.length - 1) ch = x > px ? "▶" : x < px ? "◀" : y > py ? "▼" : "▲";
      const under = this.cells[y]?.[x]?.ch;
      if (!h !== !v && (under === "─" || under === "│") && under !== ch) ch = "┼";
      this.put(x, y, ch, color);
    });

    return out;
  }
  runs(): Run[][] {
    return this.cells.map((row) => {
      const runs: Run[] = [];
      for (const c of row) {
        const last = runs.at(-1);
        if (last && last.color === c.color && last.bold === c.bold) last.text += c.ch;
        else runs.push({ text: c.ch, color: c.color, bold: c.bold });
      }

      return runs;
    });
  }
}
