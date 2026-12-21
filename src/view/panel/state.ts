/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the view holds between two events. A reload of the mod starts it anew. */

import { atom } from "claude-code";

import type { Pulse, Screen } from "../draw/scene";
import type { Tail } from "../round/journal";
import type { Table, View } from "../round/types";
import type { Frame } from "../types/index.d.ts";

/** The pane of the view. */
export const PANE = "round";

/** Counts the frames; a write of it has the view drawn again. */
export const frameAtom = atom({ plugin: "version-rounds", key: "frame" } as const, 0 as Frame);

/** What is watched: a round with its journal, or a made-up one when it has none. */
export type Source = { table: Table; journal: string | null; startedAt: number };

type Panel = {
  source: Source | null;
  /** What was read of the journal of the source. */
  tail: Tail;
  view: View | null;
  ticker: { cancel: () => void } | null;
  ticks: number;
  now: number;
  isAnimated: boolean;
  isSquare: boolean;
  /** Where the view is drawn: the band above the prompt, or a pane. */
  place: "band" | "pane";
  /** Only the first line, above the prompt. */
  isCompact: boolean;
  /** The rows asked for: null when not set, Infinity for all there are. */
  height: number | null;
  pulses: Pulse[];
  screen: Screen;
  /** The place of the selected unit in the order of the units. */
  selected: number;
  /** The columns of the graph left of the view. */
  pan: number;
  /** The frame at which each unit was seen to finish. */
  fresh: Map<string, number>;
  /** Since when each lane has been where it is. */
  since: Map<string, { key: string; at: number }>;
};

export const panel: Panel = {
  source: null,
  tail: { offset: 0, rows: [] },
  view: null,
  ticker: null,
  ticks: 0,
  now: 0,
  isAnimated: true,
  isSquare: true,
  place: "band",
  isCompact: false,
  height: null,
  pulses: [],
  screen: "flow",
  selected: 0,
  pan: 0,
  fresh: new Map(),
  since: new Map(),
};

/** Forgets what was seen of the source before. */
export function reset() {
  panel.view = null;
  panel.tail = { offset: 0, rows: [] };
  panel.ticks = 0;
  panel.pulses = [];
  panel.selected = 0;
  panel.pan = 0;
  panel.fresh.clear();
  panel.since.clear();
}
