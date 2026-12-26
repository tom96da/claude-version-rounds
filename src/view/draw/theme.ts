/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The colours and the marks of the view. */

import type { Token } from "../round/types";
import type { Scene } from "./scene";

export const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
export const HALF = "◐◓◑◒";
export const LANE_COLORS = [
  "#7aa2f7",
  "#9ece6a",
  "#e0af68",
  "#bb9af7",
  "#7dcfff",
  "#f7768e",
  "#73daca",
  "#ff9e64",
];
export const MUTED = "#565f89";
export const EDGE = "#737aa2";
export const HOT = "#ffffff";
export const WARN = "#f7768e";
export const OK = "#9ece6a";
export const BUSY = "#e0af68";

/** The colour of a lane. */
export type ColorOf = (lane: string) => string;

/** Gives each lane of the view a colour of its own, by the order of the names. */
export function laneColors({ view }: Scene): ColorOf {
  const all = [...view.tokens, ...view.queue, ...view.waiting, ...view.doneByLane];
  const lanes = [...new Set(all.map((t) => t.lane))].sort();

  return (lane) => LANE_COLORS[Math.max(0, lanes.indexOf(lane)) % LANE_COLORS.length]!;
}

/** The mark before a lane: it turns while an agent runs for it. */
export const mark = (s: Scene, t: Token) =>
  t.state !== "run" ? "○" : s.isAnimated ? SPIN[(s.frame + t.lane.length) % SPIN.length]! : "●";
