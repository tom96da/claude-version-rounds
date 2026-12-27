/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** When each lane starts, by the lane queue of the round: at most `maxLanes` lanes at once. */

import type { Unit } from "../../round/types";
import { columnsOf, laneOf } from "./columns";

/** The lanes in the order that the lane queue starts them: waited for first, longer, then the plan's. */
function startOrder(units: Unit[]) {
  const lane = new Map(units.map((u) => [u.id, laneOf(u.lane)]));
  const lanes = [...new Set(units.map((u) => laneOf(u.lane)))];
  const waited = new Set(
    units.flatMap((u) =>
      [...u.needs, ...(u.after ?? [])]
        .filter((n) => lane.has(n) && lane.get(n) !== laneOf(u.lane))
        .map((n) => lane.get(n)!),
    ),
  );
  const size = (l: string) => units.filter((u) => laneOf(u.lane) === l).length;

  return [...lanes].sort(
    (a, b) =>
      Number(waited.has(b)) - Number(waited.has(a)) ||
      size(b) - size(a) ||
      lanes.indexOf(a) - lanes.indexOf(b),
  );
}

/**
 * The column at which each lane starts. The first lanes of the queue start at 0; each next one
 * starts after the first of the lanes in progress to end, as the round starts a waiting lane when
 * a lane has ended. The unit of a step is one column, so this is an estimate of the order.
 *
 * @param units - the units
 * @param needs - the links of each unit
 * @param maxLanes - the lanes in progress at once
 */
export function laneStarts(units: Unit[], needs: Map<string, string[]>, maxLanes: number) {
  const starts = new Map<string, number>();
  const active: string[] = [];
  for (const lane of startOrder(units)) {
    if (active.length < maxLanes) {
      starts.set(lane, 0);
      active.push(lane);
      continue;
    }
    const columns = columnsOf(units, needs, starts);
    const end = (l: string) =>
      Math.max(...units.filter((u) => laneOf(u.lane) === l).map((u) => columns.get(u.id)!));
    const first = active.reduce((a, b) => (end(b) < end(a) ? b : a));
    starts.set(lane, end(first) + 1);
    active.splice(active.indexOf(first), 1, lane);
  }

  return starts;
}
