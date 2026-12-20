/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The columns beside the loop: the lanes that are queued, that wait and what is done. */

import type { Canvas } from "./canvas";
import type { Layout } from "./layout";
import { FRESH_FRAMES } from "./scene";
import type { Scene } from "./scene";
import { HOT, MUTED, OK } from "./theme";
import type { ColorOf } from "./theme";

export function queueColumn(c: Canvas, { view }: Scene, l: Layout, colorOf: ColorOf) {
  const { side, bh, y0 } = l;
  c.box(0, y0, side, bh, "QUEUE", MUTED, false);
  view.queue
    .slice(0, bh - 2)
    .forEach((q, i) =>
      c.put(2, y0 + 1 + i, `· ${q.lane}  ${q.unit}`.slice(0, side - 4), colorOf(q.lane)),
    );
}

export function waitingColumn(c: Canvas, { view }: Scene, l: Layout, colorOf: ColorOf) {
  const { side, bh, tall, vg, y1, isLow } = l;
  const waitH = tall - bh - vg;
  c.box(0, y1, side, waitH, "WAITING", MUTED, false);
  const per = isLow ? 1 : 3;
  view.waiting.slice(0, Math.floor((waitH - 2) / per)).forEach((w, i) => {
    const row = y1 + 1 + i * per;
    if (isLow)
      c.put(
        2,
        row,
        `⏸ ${w.lane} ${w.unit} < ${w.on.join(" ")}`.slice(0, side - 4),
        colorOf(w.lane),
      );
    else {
      c.put(2, row, `⏸ ${w.lane}  ${w.unit}`.slice(0, side - 4), colorOf(w.lane));
      c.put(4, row + 1, `for ${w.on.join(" ")}`.slice(0, side - 6), MUTED);
    }
  });
}

export function doneColumn(c: Canvas, s: Scene, l: Layout, colorOf: ColorOf) {
  const { view, frame } = s;
  const { side, tall, x3, y0 } = l;
  c.box(x3, y0, side, tall, `DONE ${view.done.length}`, view.done.length ? OK : MUTED, false);
  let dy = y0 + 1;
  for (const d of view.doneByLane) {
    if (dy >= y0 + tall - 1) break;
    c.put(x3 + 2, dy, d.lane.slice(0, 10), colorOf(d.lane), true);
    let dx = x3 + 2 + Math.min(11, d.lane.length + 2);
    for (const u of d.units) {
      if (dx + u.length > s.cols - 2) {
        dy++;
        dx = x3 + 4;
      }
      if (dy >= y0 + tall - 1) break;
      const isNew = s.isAnimated && frame - (s.fresh.get(u) ?? -FRESH_FRAMES) < FRESH_FRAMES;
      dx = c.put(dx, dy, u, isNew && Math.floor(frame / 3) % 2 ? HOT : OK, isNew) + 1;
    }
    dy++;
  }
}
