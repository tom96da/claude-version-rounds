/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the view holds between two events. A reload of the mod starts it anew. */

import { atom } from "claude-code";

import type { Pulse, Screen } from "../draw/scene";
import type { DesignTable, DesignView } from "../round/design";
import type { Tail } from "../round/journal";
import type { Table, View } from "../round/types";
import type { Frame } from "../types/index.d.ts";

/** The pane of the view. */
export const PANE = "round";

/** Counts the frames; a write of it has the view drawn again. */
export const frameAtom = atom({ plugin: "version-rounds", key: "frame" } as const, 0 as Frame);

/** What is watched: a round with its journal, or a made-up one when it has none. */
export type Source = (
  | {
      kind: "implement";
      table: Table;
      /** The directory of the table, which holds the live plan `units.run.json` once the round changes it. */
      dir?: string;
      /** When the live plan was read last. */
      planAt?: number;
    }
  | { kind: "design"; designs: DesignTable }
) & {
  /** The journal of the run, or null for a made-up round. */
  journal: string | null;
  startedAt: number;
  runId?: string;
};

/** What a view shows before the first reading, and for a design round, which has no units. */
export const EMPTY_VIEW: View = {
  version: "",
  total: 0,
  done: [],
  tokens: [],
  queue: [],
  waiting: [],
  doneByLane: [],
  sides: [],
  prs: [],
};

type Panel = {
  source: Source | null;
  /** What was read of the journal of the source. */
  tail: Tail;
  view: View | null;
  /** What a design round does; its `view` is the empty one. */
  designView: DesignView | null;
  /** Whether a round of the plugin is opened as it starts. */
  auto: boolean;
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
  designView: null,
  auto: false,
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
  panel.designView = null;
  panel.screen = "flow";
  panel.tail = { offset: 0, rows: [] };
  panel.ticks = 0;
  panel.pulses = [];
  panel.selected = 0;
  panel.pan = 0;
  panel.fresh.clear();
  panel.since.clear();
}
