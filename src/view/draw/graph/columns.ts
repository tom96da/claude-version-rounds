/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The column of each unit of the graph. */

import type { Unit } from "../../round/types";

/** The lane of a line: `WA+keys` is a line of the lane `WA`. */
export const laneOf = (line: string) => line.split("+")[0]!;

/**
 * The column of each unit: after every unit it needs that is among them, and not before the start
 * of its lane.
 */
export function columnsOf(
  units: Unit[],
  needs: Map<string, string[]>,
  starts: Map<string, number> = new Map(),
) {
  const unitsById = new Map(units.map((u) => [u.id, u]));
  const among = new Set(units.map((u) => u.id));
  const columns = new Map<string, number>();
  const of = (id: string): number => {
    let found = columns.get(id);
    if (found === undefined) {
      columns.set(id, 0);
      const before = (needs.get(id) ?? []).filter((n) => among.has(n));
      const floor = starts.get(laneOf(unitsById.get(id)!.lane)) ?? 0;
      found = Math.max(floor, before.length ? 1 + Math.max(...before.map(of)) : 0);
      columns.set(id, found);
    }

    return found;
  };
  for (const u of units) of(u.id);

  return columns;
}
