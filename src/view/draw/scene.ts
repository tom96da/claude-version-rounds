/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What a drawing is made from, and what it gives. */

import type { DesignView } from "../round/design";
import type { Stage, Table, View } from "../round/types";

export type Run = { text: string; color?: string; bold?: boolean };
export type Node = Stage | "queue" | "done";
export type Pulse = { lane: string; from: Node; to: Node; at: number };
/** The screens of the view: the loop of the stages, the way of each PR, the lanes as rows. */
export const SCREENS = ["flow", "pr", "lane"] as const;
/** The screens of a design round: the loop of its stages, and a row for each design. */
export const DESIGN_SCREENS = ["flow", "designs"] as const;
export type Screen = (typeof SCREENS)[number] | (typeof DESIGN_SCREENS)[number];

/** Cells that a drawing leaves blank for a button, by the line and the column. */
export type Slot = {
  row: number;
  col: number;
  width: number;
  key: "left" | "right" | "prev" | "next";
};
/** The cells of a button of one mark, as `h: ◀`, and of one with a word, as `k: prev`. */
export const [MARK_WIDTH, WORD_WIDTH] = [4, 8];

export type Scene = {
  /** A design round: what it does, drawn in place of the units and PRs of an implementation round. */
  designs?: DesignView;
  /** The units and PRs, which the graph screens are drawn from. */
  table?: Table;
  /** The screen to draw, the loop of the stages when none is named. */
  screen?: Screen;
  /** The place of the selected unit in the order of the units. */
  selected?: number;
  /** The columns of the graph that lie left of the view. */
  pan?: number;
  view: View;
  cols: number;
  rows: number;
  frame: number;
  isAnimated: boolean;
  elapsed: string;
  pulses: Pulse[];
  /** Frame at which a unit was seen to finish. */
  fresh: Map<string, number>;
  /** How long a lane has been in its state, in words. */
  age: Map<string, string>;
  titles: Map<string, string>;
  /** Columns at the right of the first line that stay free, for the buttons. */
  reserved?: number;
  /** A short word at the right end of the last line, such as the size of the place drawn in. */
  note?: string;
};

/** The frames that a token takes to travel to its next state. */
export const PULSE_FRAMES = 12;
/** The frames for which what was just finished is shown as new. */
export const FRESH_FRAMES = 40;
