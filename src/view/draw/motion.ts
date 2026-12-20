/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What moves along the arrows. */

import type { Token } from "../round/types";
import type { Canvas, Point } from "./canvas";
import { PULSE_FRAMES } from "./scene";
import type { Scene } from "./scene";
import type { ColorOf } from "./theme";

/** The cells from one moving dot to the next on an arrow. */
const DOT_GAP = 3;
/** The frames for which a box flashes once a token has reached it. */
const FLASH_FRAMES = 8;

/** The cells of each arrow, by where it starts and ends. */
export type Arrows = Map<string, Point[]>;

/** The stages that a token has just reached. */
export function flashing({ isAnimated, pulses, frame }: Scene) {
  const since = (at: number) => frame - at - PULSE_FRAMES;

  return new Set<string>(
    isAnimated
      ? pulses.filter((p) => since(p.at) >= 0 && since(p.at) < FLASH_FRAMES).map((p) => p.to)
      : [],
  );
}

/** The lanes between two stages go along the arrow, again and again. */
export function movingLanes(c: Canvas, s: Scene, arrows: Arrows, colorOf: ColorOf) {
  const { view, frame } = s;
  const edges = new Map<string, Token[]>();
  for (const t of view.tokens.filter((x) => x.state === "move")) {
    const edge = `${t.from}>${t.stage}`;
    edges.set(edge, [...(edges.get(edge) ?? []), t]);
  }
  for (const [edge, lanes] of edges) {
    const cells = arrows.get(edge);
    if (!cells) continue;
    // a dot in the colour of the lane alone: the arrows are too short for names. The dots keep
    // their distance, so a loop longer than the arrow takes the lanes past one after another
    const loop = Math.max(cells.length, lanes.length * DOT_GAP);
    lanes.forEach((t, k) => {
      const step = s.isAnimated ? Math.floor(frame / 2) : Math.floor(cells.length / 2);
      const cell = cells[(step + k * DOT_GAP) % loop];
      if (cell) c.put(cell[0], cell[1], "●", colorOf(t.lane), true);
    });
  }
}

/** A token travels once from a state to the next. */
export function travellingTokens(c: Canvas, s: Scene, arrows: Arrows, colorOf: ColorOf) {
  const { frame } = s;
  if (s.isAnimated)
    for (const p of s.pulses) {
      const cells = arrows.get(`${p.from}>${p.to}`);
      const t = (frame - p.at) / PULSE_FRAMES;
      if (!cells || t < 0 || t >= 1) continue;
      const i = Math.floor(t * cells.length);
      for (const [back, ch] of [
        [2, "·"],
        [1, "•"],
        [0, "●"],
      ] as const) {
        const cell = cells[i - back];
        if (cell) c.put(cell[0], cell[1], ch, colorOf(p.lane), true);
      }
    }
}
