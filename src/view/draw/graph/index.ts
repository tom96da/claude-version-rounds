/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The graph of the units with their links, a row for each lane. */

import { Canvas } from "../canvas";
import { footer } from "../footer";
import { header } from "../header";
import type { Run, Scene } from "../scene";
import { BUSY, HOT, MUTED, WARN } from "../theme";
import type { ColorOf } from "../theme";
import { laneBoard, laneLayout, laneSlots } from "./laneBoard";
import { directNeeds, selection } from "./links";
import { lookOf } from "./marks";

/** The first row below the header. */
const TOP = 3;
/** The lines below the graph: the selection, the side tracks and the PR stage. */
const BELOW = 4;

/** What the selected unit needs and what it unblocks, on one line. */
function chosenLine(c: Canvas, s: Scene, y: number) {
  const chosen = selection(s.table!, s.selected ?? 0);
  const state = (id: string) => (s.view.done.includes(id) ? "✔" : "·") + id;
  let x = c.put(1, y, `selected ${chosen.id}`, HOT, true);
  x = c.put(x + 2, y, `needs ${chosen.needs.map(state).join(" ") || "nothing"}`, WARN);
  x = c.put(x + 3, y, `unblocks ${chosen.unblocks.map(state).join(" ") || "nothing"}`, BUSY);
  const pr = s.table!.prs.find((p) => p.units.includes(chosen.id!));
  if (pr) c.put(x + 3, y, pr.id, MUTED);
}

export function graph(s: Scene, colorOf: ColorOf): Run[][] {
  const needs = directNeeds(s.table!.units);
  const chosen = selection(s.table!, s.selected ?? 0);
  const looks = (id: string) => lookOf(s, id, chosen, colorOf);
  const lanes = laneLayout(s, needs);
  const bottom = TOP + lanes.h;
  const c = new Canvas(s.cols, bottom + BELOW);
  header(c, s);
  laneBoard(c, s, lanes, looks, needs, TOP, colorOf);
  chosenLine(c, s, bottom);
  const last = footer(c, s, bottom + 1, colorOf);

  return c.runs().slice(0, last + 1);
}

/** The places of the buttons of the lane graph. */
export const graphSlots = (s: Scene) => laneSlots(s, directNeeds(s.table!.units), TOP);
