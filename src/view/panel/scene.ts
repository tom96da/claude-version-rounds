/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What there is to draw now. */

import type { Scene } from "../draw/scene";
import type { View } from "../round/types";
import { panel } from "./state";
import type { Source } from "./state";

/** A span of time as m:ss, or h:mm:ss from an hour on. */
function clockText(ms: number) {
  const all = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(all / 60);
  const sec = String(all % 60).padStart(2, "0");

  return m >= 60
    ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${sec}`
    : `${m}:${sec}`;
}

export function sceneOf(
  source: Source,
  view: View,
  cols: number,
  rows: number,
  frame: number,
): Scene {
  const { now, isAnimated, pulses, fresh, since } = panel;

  if (source.kind === "design")
    return {
      view,
      designs: panel.designView ?? undefined,
      screen: panel.screen,
      cols,
      rows,
      frame,
      isAnimated,
      elapsed: clockText(now - source.startedAt),
      pulses,
      fresh,
      age: new Map(),
      titles: new Map(),
    };

  return {
    view,
    table: source.table,
    screen: panel.screen,
    selected: panel.selected,
    pan: panel.pan,
    cols,
    rows,
    frame,
    isAnimated,
    elapsed: clockText(now - source.startedAt),
    pulses,
    fresh,
    age: new Map([...since].map(([lane, v]) => [lane, clockText(now - v.at)])),
    titles: new Map(source.table.units.map((u) => [u.id, u.title])),
  };
}
