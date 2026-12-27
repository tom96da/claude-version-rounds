/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Reads the round again and notes what moved, on a clock while the view is open. */

import { update } from "claude-code";
import type { EngineInterface } from "claude-code";

import { FRESH_FRAMES, PULSE_FRAMES } from "../draw/scene";
import type { Node } from "../draw/scene";
import { demoJournal } from "../round/demo";
import { derive } from "../round/derive";
import { deriveDesign } from "../round/design";
import { readTail } from "../round/journal";
import { withPlan } from "../round/table";
import type { Table, View } from "../round/types";
import { EMPTY_VIEW, frameAtom, panel } from "./state";
import type { Source } from "./state";

const TICK_MS = 150;
const POLL_TICKS = 7;

export function stop() {
  panel.ticker?.cancel();
  panel.ticker = null;
}

/** The rows of the journal as it stands, or null when it cannot be read. */
async function rowsOf($: EngineInterface, source: Source) {
  const path = source.journal;
  if (!path)
    return source.kind === "implement"
      ? demoJournal(source.table, Math.floor(panel.ticks / 4) + 3)
      : [];
  try {
    await readTail((offset, length) => $.fs.read(path, { offset, length }), panel.tail);
  } catch {
    return null;
  }

  return panel.tail.rows;
}

/** Takes the live plan that the round wrote when it split, moved or deferred a unit. */
async function followPlan($: EngineInterface, source: Source) {
  if (source.kind !== "implement" || !source.dir) return;
  const path = `${source.dir}/units.run.json`;
  try {
    const at = (await $.fs.stat(path)).mtimeMs;
    // a file from before the run is the plan of an earlier one
    if (at === source.planAt || at < source.startedAt) return;
    source.table = withPlan(source.table, await $.fs.read(path));
    source.planAt = at;
  } catch {
    // no live plan yet, or one that is being written
  }
}

/** Starts the movements of the lanes that changed their state and of the units just finished. */
function noteMoves(table: Table, before: View, next: View, frame: number) {
  const was = new Map(before.tokens.map((t) => [t.lane, t]));
  for (const t of next.tokens) {
    const old = was.get(t.lane);
    const from: Node = !old ? "queue" : old.unit !== t.unit ? "record" : old.stage;
    if (from !== t.stage) panel.pulses.push({ lane: t.lane, from, to: t.stage, at: frame });
  }
  for (const id of next.done)
    if (!before.done.includes(id)) {
      panel.fresh.set(id, frame);
      // a unit that a plan change took away has no lane to move on
      const lane = table.units.find((u) => u.id === id)?.lane;
      if (lane) panel.pulses.push({ lane, from: "record", to: "done", at: frame });
    }
}

/** Drops what has finished moving, and notes since when each lane is where it is. */
function age(next: View, frame: number) {
  panel.pulses = panel.pulses.filter((p) => frame - p.at < PULSE_FRAMES + 8);
  for (const [id, at] of panel.fresh) if (frame - at >= FRESH_FRAMES) panel.fresh.delete(id);
  for (const t of next.tokens) {
    const key = `${t.unit} ${t.stage} ${t.round}`;
    if (panel.since.get(t.lane)?.key !== key) panel.since.set(t.lane, { key, at: panel.now });
  }
}

export async function refresh($: EngineInterface, frame: number) {
  const { source } = panel;
  if (!source) return;
  const rows = await rowsOf($, source);
  if (!rows) return;
  panel.now = await $.clock.now();
  if (source.kind === "design") {
    panel.designView = deriveDesign(source.designs, rows);
    panel.view = EMPTY_VIEW;

    return;
  }
  await followPlan($, source);
  const next = derive(source.table, rows);
  if (panel.view) noteMoves(source.table, panel.view, next, frame);
  age(next, frame);
  panel.view = next;
}

export function startTicker($: EngineInterface) {
  stop();
  panel.ticker = $.clock.every(TICK_MS, () => {
    panel.ticks++;
    void (async () => {
      const isPoll = panel.ticks % POLL_TICKS === 0;
      if (isPoll) await refresh($, panel.ticks);
      if (panel.isAnimated || isPoll) await update($, frameAtom, () => panel.ticks);
    })();
  });
}
