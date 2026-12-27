/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Which unit follows which: the links of the graph, its columns and the order of its units. */

import type { Table, Unit } from "../../round/types";
import { columnsOf } from "./columns";
import { laneStarts } from "./queue";

export { columnsOf };

/**
 * The units that each unit follows: the one before it in its line and those it needs. A fork line
 * (`<lane>+<branch>`) starts at the unit before the fork in its lane, as the round starts it.
 */
function follows(units: Unit[]) {
  const last = new Map<string, string>();

  return new Map(
    units.map((u) => {
      const parent = u.lane.includes("+") ? u.lane.slice(0, u.lane.indexOf("+")) : undefined;
      const before = last.get(u.lane) ?? (parent ? last.get(parent) : undefined);
      last.set(u.lane, u.id);

      return [u.id, [...new Set([...(before ? [before] : []), ...u.needs, ...(u.after ?? [])])]];
    }),
  );
}

/** The links of each unit, without those that another of its links brings. */
export function directNeeds(units: Unit[]) {
  const all = follows(units);
  const known = new Map<string, Set<string>>();
  const before = (id: string): Set<string> => {
    let found = known.get(id);
    if (!found) {
      found = new Set();
      known.set(id, found);
      for (const n of all.get(id) ?? []) for (const x of [n, ...before(n)]) found.add(x);
    }

    return found;
  };

  return new Map(
    units.map((u) => {
      const own = all.get(u.id)!;

      return [u.id, own.filter((n) => !own.some((other) => other !== n && before(other).has(n)))];
    }),
  );
}

/** The columns of the units, with the lane queue of the round: `maxLanes` lanes at once, 4 by default. */
export function columnsFor(units: Unit[], needs: Map<string, string[]>, maxLanes = 4) {
  return columnsOf(units, needs, laneStarts(units, needs, maxLanes));
}

/** The units from left to right, and in a column by their lines, to step through them. */
export function unitOrder(table: Table) {
  const columns = columnsFor(table.units, directNeeds(table.units), table.maxLanes);
  const lines = [...new Set(table.units.map((u) => u.lane))];
  const place = (u: Unit) => columns.get(u.id)! * lines.length + lines.indexOf(u.lane);

  return [...table.units].sort((a, b) => place(a) - place(b)).map((u) => u.id);
}

/** The selected unit with those it needs and those that need it. */
export function selection(table: Table, selected: number) {
  const order = unitOrder(table);
  const id = order[((selected % order.length) + order.length) % order.length];
  const needs = directNeeds(table.units);

  return {
    id,
    needs: id ? (needs.get(id) ?? []) : [],
    unblocks: table.units.filter((u) => needs.get(u.id)?.includes(id!)).map((u) => u.id),
  };
}
