/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The round as one loop of stages, for a view with the room for it. */

import { Canvas } from "./canvas";
import { footer } from "./footer";
import { header } from "./header";
import { across, layoutOf, routesOf } from "./layout";
import type { Layout } from "./layout";
import { flashing, movingLanes, travellingTokens } from "./motion";
import type { Arrows } from "./motion";
import type { Run, Scene } from "./scene";
import { doneColumn, queueColumn, waitingColumn } from "./sides";
import { stageBoxes } from "./stages";
import { EDGE, MUTED } from "./theme";
import type { ColorOf } from "./theme";

/** The arrows between the boxes with their words, and the cells of each arrow. */
function arrows(c: Canvas, l: Layout): Arrows {
  const { mid, bh, x1, x2, y0, y1, y2 } = l;
  const cx = (x: number, part: number) => across(l, x, part);
  const half = Math.floor(bh / 2);
  const drawn = new Map(Object.entries(routesOf(l)).map(([k, p]) => [k, c.path(p, EDGE)]));
  c.put(cx(x2, 0.35) - 9, y1 + bh + 1, "findings", MUTED);
  c.put(cx(x2, 0.65) + 2, y1 + bh + 1, "re-review", MUTED);
  c.put(x1 + mid + 2, y2 + half + 2, "fail", MUTED);
  c.put(cx(x1, 0.35) + 2, y0 + bh + 1, "next unit", MUTED);

  return drawn;
}

/** Each part is drawn over the ones before it. */
export function diagram(s: Scene, colorOf: ColorOf): Run[][] {
  const c = new Canvas(s.cols, s.rows);
  const l = layoutOf(s.cols, s.rows);
  header(c, s);
  const drawn = arrows(c, l);
  stageBoxes(c, s, l, flashing(s), colorOf);
  queueColumn(c, s, l, colorOf);
  waitingColumn(c, s, l, colorOf);
  doneColumn(c, s, l, colorOf);
  movingLanes(c, s, drawn, colorOf);
  travellingTokens(c, s, drawn, colorOf);
  const last = footer(c, s, l.y0 + l.tall, colorOf);

  return c.runs().slice(0, last + 1);
}
