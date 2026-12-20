/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The boxes of the stages, each with the lanes that run or wait in it. */

import type { Stage, Token } from "../round/types";
import type { Canvas, Point } from "./canvas";
import type { Layout } from "./layout";
import type { Scene } from "./scene";
import { BUSY, HOT, mark, MUTED, WARN } from "./theme";
import type { ColorOf } from "./theme";

/** Where a lane stands in a box. */
type Spot = {
  row: number;
  /** Whether its title goes on the row below. */
  hasTitle: boolean;
};

function token(c: Canvas, s: Scene, l: Layout, t: Token, x: number, at: Spot, color: string) {
  const looping = t.round >= 3;
  const isWaiting = t.state === "wait";
  const tone = isWaiting
    ? MUTED
    : looping && s.isAnimated && Math.floor(s.frame / 4) % 2
      ? WARN
      : color;
  let tx = c.put(x + 3, at.row, `${mark(s, t)} ${t.lane}  ${t.unit}`, tone, !isWaiting);
  if (t.round > 1) tx = c.put(tx + 2, at.row, `↻${t.round}`, looping ? WARN : BUSY, true);
  const waits = t.wait ? `waits: ${t.wait}` : "waiting";
  c.put(tx + 2, at.row, isWaiting ? waits : (s.age.get(t.lane) ?? ""), MUTED);
  if (at.hasTitle)
    c.put(x + 5, at.row + 1, (s.titles.get(t.unit) ?? "").slice(0, l.mid - 7), MUTED);
}

/** The lanes in a box, each on as many rows as the box has room for. */
function tokens(c: Canvas, s: Scene, l: Layout, here: Token[], [x, y]: Point, colorOf: ColorOf) {
  const inner = l.bh - 2;
  const each =
    here.length * 3 <= inner + 1 ? 3 : here.length * 2 <= inner || here.length === 1 ? 2 : 1;
  here.slice(0, Math.max(1, Math.floor(inner / each))).forEach((t, i) => {
    const row = y + 1 + i * each + (each > 1 && inner > here.length * each ? 1 : 0);
    const hasTitle = each > 1 && row + 1 <= y + l.bh - 2;
    token(c, s, l, t, x, { row, hasTitle }, colorOf(t.lane));
  });
}

/**
 * Draws the six boxes.
 *
 * @param c - the grid
 * @param s - what is drawn
 * @param l - where the boxes stand
 * @param colorOf - the colour of each lane
 * @param flashing - the stages that a token has just reached
 */
export function stageBoxes(
  c: Canvas,
  s: Scene,
  l: Layout,
  flashing: Set<string>,
  colorOf: ColorOf,
) {
  for (const stage of Object.keys(l.at) as Stage[]) {
    const [x, y] = l.at[stage];
    const here = s.view.tokens.filter((t) => t.stage === stage && t.state !== "move");
    const running = here.filter((t) => t.state === "run").length;
    const color = here.length
      ? colorOf(here.find((t) => t.state === "run")?.lane ?? here[0]!.lane)
      : MUTED;
    c.box(
      x,
      y,
      l.mid,
      l.bh,
      running ? `${stage.toUpperCase()} · ${running} running` : stage.toUpperCase(),
      flashing.has(stage) ? HOT : color,
      running > 0 || flashing.has(stage),
    );
    tokens(c, s, l, here, l.at[stage], colorOf);
  }
}
