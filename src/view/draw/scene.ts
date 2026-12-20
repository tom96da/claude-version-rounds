/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What a drawing is made from, and what it gives. */

import type { Stage, View } from "../round/types";

export type Run = { text: string; color?: string; bold?: boolean };
export type Node = Stage | "queue" | "done";
export type Pulse = { lane: string; from: Node; to: Node; at: number };
export type Scene = {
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
