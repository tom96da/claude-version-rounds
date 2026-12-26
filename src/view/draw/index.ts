/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Draws the round: the diagram, a list where it has no room, or its first line alone. */

import { Canvas } from "./canvas";
import { designColors } from "./design/colors";
import { designFlow } from "./design/flow";
import { designTable } from "./design/table";
import { diagram } from "./diagram";
import { graph, graphSlots } from "./graph/index";
import { header } from "./header";
import { list } from "./list";
import { prScreen } from "./prs";
import type { Run, Scene, Slot } from "./scene";
import { laneColors } from "./theme";

/** The first line alone: the version, the progress and the time. */
export function headline(s: Scene): Run[] {
  const c = new Canvas(s.cols, 1);
  header(c, s);

  return c.runs()[0]!;
}

/** A terminal too small for the diagram gets one line for each lane. */
export function draw(s: Scene): Run[][] {
  if (s.designs && s.cols >= 90) {
    const designColor = designColors(s);

    return s.screen === "designs" ? designTable(s, designColor) : designFlow(s, designColor);
  }
  const colorOf = laneColors(s);

  // these screens scroll where they are higher than the view, so they need the width only
  if (s.table && s.cols >= 90) {
    if (s.screen === "pr") return prScreen(s, colorOf);
    if (s.screen === "lane") return graph(s, colorOf);
  }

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

/** The cells that the drawing of a scene leaves blank for buttons. */
export function slotsOf(s: Scene): Slot[] {
  return s.screen === "lane" && s.table && s.cols >= 90 ? graphSlots(s) : [];
}
