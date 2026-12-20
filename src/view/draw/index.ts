/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Draws the round: the diagram, a list where it has no room, or its first line alone. */

import { Canvas } from "./canvas";
import { diagram } from "./diagram";
import { header } from "./header";
import { list } from "./list";
import type { Run, Scene } from "./scene";
import { laneColors } from "./theme";

/** The first line alone: the version, the progress and the time. */
export function headline(s: Scene): Run[] {
  const c = new Canvas(s.cols, 1);
  header(c, s);

  return c.runs()[0]!;
}

/** A terminal too small for the diagram gets one line for each lane. */
export function draw(s: Scene): Run[][] {
  const colorOf = laneColors(s);

  return s.cols < 90 || s.rows < 26 ? list(s, colorOf) : diagram(s, colorOf);
}

/**
 * The columns and rows to draw in. A square looks square when it has half as many rows as
 * columns, since a cell is about twice as high as wide. A short pane narrows the square, but not
 * below the width that the diagram needs.
 */
export function frameOf(cols: number, rows: number, isSquare: boolean) {
  if (!isSquare) return { cols, rows };
  const high = Math.min(rows, Math.floor(cols / 2));

  return { cols: Math.min(cols, Math.max(high * 2, 100)), rows: high };
}
