/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

import { Canvas } from "./canvas";
import { designHeader } from "./design/header";
import { FRESH_FRAMES } from "./scene";
import type { Scene } from "./scene";
import { BUSY, EDGE, HALF, HOT, MUTED, OK } from "./theme";

/** The first two lines: the version, the progress and the time, then the PRs. */
export function header(c: Canvas, s: Scene) {
  if (s.designs) return designHeader(c, s);
  let x = c.put(1, 0, `${s.view.version}  IMPLEMENT  `, HOT, true);
  x = progressBar(c, s, x);
  x = c.put(x, 0, `  ${s.view.done.length}/${s.view.total} units`, HOT, true);
  c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);
  prRow(c, s);
}

/** The bar of the finished units, from a column of the first line; returns the column after it. */
function progressBar(c: Canvas, s: Scene, from: number) {
  const { view, frame } = s;
  let x = from;
  const width = Math.max(10, Math.min(80, c.w - 56 - (s.reserved ?? 0)));
  const cellsPer = width / Math.max(1, view.total);
  const filled = Math.round(view.done.length * cellsPer);
  const newest = [...s.fresh.values()].filter((at) => frame - at < FRESH_FRAMES);
  const growing = Math.min(filled, Math.round(newest.length * cellsPer));
  for (let i = 0; i < width; i++) {
    if (i >= filled) x = c.put(x, 0, "░", MUTED);
    else if (s.isAnimated && i >= filled - growing) {
      // cells just gained are dots that thin out to the right and twinkle
      const t = (i - (filled - growing) + 1) / growing;
      const dots = 8 - Math.round(5 * t);
      let mask = 0;
      for (let k = 0, b = (i * 5 + Math.floor((frame + i) / 3)) % 8; k < dots; k++)
        mask |= 1 << ((b + k * 3) % 8);
      x = c.put(x, 0, String.fromCharCode(0x2800 + mask), OK, true);
    } else x = c.put(x, 0, "█", OK);
  }

  return x;
}

/** The PRs, each with its state. */
function prRow(c: Canvas, { view, frame, isAnimated }: Scene) {
  let x = 1;
  for (const p of view.prs) {
    const mark =
      p.state === "done"
        ? "✔"
        : p.state === "active"
          ? isAnimated
            ? HALF[Math.floor(frame / 3) % 4]!
            : "◐"
          : "·";
    const color = p.state === "done" ? OK : p.state === "active" ? BUSY : MUTED;
    x = c.put(x, 1, `${p.id} ${mark}   `, color, p.state === "active");
  }
}
