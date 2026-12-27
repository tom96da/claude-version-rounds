/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Reads the units table of a round, and holds a made-up one. */

import type { Table, Unit } from "./types";

/** Reads a units table, or the input object of a workflow, which holds one. */
export function parseTable(text: string): Table {
  const d = JSON.parse(text);
  const units: Unit[] = (d.units ?? []).map((u: any) => ({
    id: u.id,
    lane: u.branch ? `${u.lane}+${u.branch}` : u.lane,
    needs: u.needs ?? [],
    ...(u.after?.length ? { after: u.after as string[] } : {}),
    title: u.title ?? "",
  }));

  return {
    version: d.version ?? "?",
    units,
    prs: (d.prs ?? []).map((p: any) => ({ id: p.id, units: p.units ?? [], branch: p.branch })),
    done: Object.keys(d.done ?? {}),
    donePrs: Object.keys(d.donePrs ?? {}),
    maxLanes: [d.maxLanes, d.project?.maxLanes].find((v) => Number.isInteger(v) && v >= 1),
  };
}

/**
 * The units and PRs of the plan that the round changed (`units.run.json`), with what the view knows
 * of the run kept: the units that were done at the start, and the limit of the lanes.
 *
 * @param table - the table that the view has
 * @param text - the text of the live plan
 */
export function withPlan(table: Table, text: string): Table {
  const live = parseTable(text);

  return {
    ...table,
    units: live.units,
    prs: live.prs,
    maxLanes: table.maxLanes ?? live.maxLanes,
  };
}

/** A small table for the demo that is given none. */
export function sampleTable(): Table {
  const u = (id: string, lane: string, needs: string[] = []) => ({
    id,
    lane,
    needs,
    title: `unit ${id}`,
  });

  return {
    version: "demo",
    units: [
      u("D-1", "WDC"),
      u("D-2", "WCL"),
      u("A-1", "WAB"),
      u("A-2", "WAB", ["A-1", "D-1"]),
      u("A-3", "WAB", ["A-2"]),
      u("C-1", "WO"),
      u("C-2", "WS"),
      u("C-3", "WCD", ["A-2", "C-1", "C-2"]),
      u("E-1", "WE"),
      u("E-2", "WE", ["D-2"]),
    ],
    prs: [
      { id: "PR1", units: ["D-1", "D-2"] },
      { id: "PR2", units: ["A-1", "A-2", "A-3"] },
      { id: "PR3", units: ["C-1", "C-2", "C-3", "E-1", "E-2"] },
    ],
    done: [],
    donePrs: [],
  };
}
