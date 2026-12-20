/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Where the boxes of the diagram and the arrows between them stand, by the size of the view. */

import type { Stage } from "../round/types";
import type { Point } from "./canvas";

export type Layout = {
  /** The width of the columns beside the loop, and of a box of the loop. */
  side: number;
  mid: number;
  /** The height of a box of the loop, and of the three rows of them. */
  bh: number;
  tall: number;
  /** A low view, as in the band above the prompt, has shorter gaps and boxes. */
  isLow: boolean;
  vg: number;
  x1: number;
  x2: number;
  x3: number;
  y0: number;
  y1: number;
  y2: number;
  /** The top left corner of the box of each stage. */
  at: Record<Stage, Point>;
};

export function layoutOf(cols: number, rows: number): Layout {
  const side = Math.max(18, Math.min(30, Math.floor(cols * 0.17)));
  const gap = 7;
  const mid = Math.floor((cols - 2 * side - 3 * gap) / 2);
  const isLow = rows < 34;
  const vg = isLow ? 2 : 3;
  const top = 3;
  // the side tracks and the PR stage: three lines, and one row left under them
  const bottom = 4;
  const bh = Math.max(isLow ? 5 : 6, Math.min(16, Math.floor((rows - top - bottom - 2 * vg) / 3)));
  const x1 = side + gap;
  const x2 = x1 + mid + gap;
  const x3 = cols - side;
  const [y0, y1, y2] = [top, top + bh + vg, top + 2 * (bh + vg)];
  const at: Record<Stage, Point> = {
    implement: [x1, y0],
    commit: [x2, y0],
    record: [x1, y1],
    review: [x2, y1],
    checks: [x1, y2],
    fix: [x2, y2],
  };

  return { side, mid, bh, tall: 3 * bh + 2 * vg, isLow, vg, x1, x2, x3, y0, y1, y2, at };
}

/** A column inside a box of the loop, a part of its width from its left. */
export const across = (l: Layout, x: number, part: number) => x + Math.floor(l.mid * part);

/** The path of each arrow, by where it starts and ends. */
export function routesOf(l: Layout): Record<string, Point[]> {
  const { side, mid, bh, isLow, x1, x2, x3, y0, y1, y2 } = l;
  const cx = (x: number, part: number) => across(l, x, part);
  const half = Math.floor(bh / 2);
  // the row on which the path of a passed review turns to the checks, above the arrow head
  const turn = y1 + bh + (isLow ? 0 : 1);

  return {
    "queue>implement": [
      [side, y0 + half],
      [x1 - 1, y0 + half],
    ],
    "implement>commit": [
      [x1 + mid, y0 + half],
      [x2 - 1, y0 + half],
    ],
    "commit>review": [
      [cx(x2, 0.5), y0 + bh],
      [cx(x2, 0.5), y1 - 1],
    ],
    "review>fix": [
      [cx(x2, 0.35), y1 + bh],
      [cx(x2, 0.35), y2 - 1],
    ],
    "fix>review": [
      [cx(x2, 0.65), y2 - 1],
      [cx(x2, 0.65), y1 + bh],
    ],
    "fix>checks": [
      [x2 - 1, y2 + half - 1],
      [x1 + mid, y2 + half - 1],
    ],
    "checks>fix": [
      [x1 + mid, y2 + half + 1],
      [x2 - 1, y2 + half + 1],
    ],
    "review>checks": [
      [x2 - 1, y1 + half],
      [x2 - 4, y1 + half],
      [x2 - 4, turn],
      [cx(x1, 0.8), turn],
      [cx(x1, 0.8), y2 - 1],
    ],
    "checks>record": [
      [cx(x1, 0.35), y2 - 1],
      [cx(x1, 0.35), y1 + bh],
    ],
    "record>implement": [
      [cx(x1, 0.35), y1 - 1],
      [cx(x1, 0.35), y0 + bh],
    ],
    "record>done": [
      [cx(x1, 0.8), y1 - 1],
      [cx(x1, 0.8), y1 - 2],
      [x3 - 1, y1 - 2],
    ],
  };
}
