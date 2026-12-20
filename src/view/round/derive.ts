/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the view shows of a round: where each lane is, the side tracks and the PRs. */

import { readHistory } from "./history";
import type { History, Last } from "./history";
import type { Row } from "./journal";
import { namesOf, NEXT, SIDE, UNIT_STAGE, verbOf } from "./labels";
import type { PrState, Side, Table, Token, View } from "./types";

/** The units that an agent of a stage works for now. */
function activeUnits(table: Table, running: string[]) {
  const units = new Set(table.units.map((u) => u.id));

  return new Set(
    running
      .filter((l) => UNIT_STAGE[verbOf(l)])
      .flatMap((l) => namesOf(l).filter((w) => units.has(w))),
  );
}

function tokenOf(last: Last, active: Set<string>, running: string[]): Token {
  const { lane, unit, stage, isEnded, round } = last;
  const own = { lane, unit, round };
  if (stage && active.has(unit)) return { ...own, stage, state: "run" };
  const side = running.find((l) => SIDE[verbOf(l)] && namesOf(l).includes(unit));
  if (side) return { ...own, stage: stage ?? "implement", state: "wait", wait: verbOf(side) };
  if (!stage) return { ...own, stage: "implement", state: "move", from: "queue" };
  const next = isEnded ? NEXT[stage] : undefined;

  return next
    ? { ...own, stage: next, state: "move", from: stage }
    : { ...own, stage, state: "wait" };
}

/** One token per lane: its latest unit that is not finished. */
function laneTokens(table: Table, { latest, done, running }: History) {
  const active = activeUnits(table, running);
  const byLane = new Map<string, Last>();
  for (const t of latest.values()) {
    if (done.has(t.unit) && !active.has(t.unit)) continue;
    const other = byLane.get(t.lane);
    if (!other || other.at < t.at) byLane.set(t.lane, t);
  }

  return Array.from(byLane.values(), (last) => tokenOf(last, active, running));
}

/** The lanes beside the loop: those with units to start, and the finished units of each lane. */
function idleLanes(table: Table, done: Set<string>, busy: Set<string>) {
  const queue: View["queue"] = [];
  const waiting: View["waiting"] = [];
  const doneByLane: View["doneByLane"] = [];
  for (const lane of new Set(table.units.map((u) => u.lane))) {
    const own = table.units.filter((u) => u.lane === lane);
    const finished = own.filter((u) => done.has(u.id)).map((u) => u.id);
    if (finished.length) doneByLane.push({ lane, units: finished });
    if (busy.has(lane)) continue;
    const next = own.find((u) => !done.has(u.id));
    if (!next) continue;
    const on = next.needs.filter((n) => !done.has(n));
    if (on.length) waiting.push({ lane, unit: next.id, on });
    else queue.push({ lane, unit: next.id });
  }

  return { queue, waiting, doneByLane };
}

function sideTracks(table: Table, running: string[]): Side[] {
  const lanes = new Map(table.units.map((u) => [u.id, u.lane]));
  const prIds = new Set(table.prs.map((p) => p.id));

  return running.flatMap((label) => {
    const kind = SIDE[verbOf(label)];
    if (!kind) return [];
    const id = namesOf(label).find((w) => lanes.has(w) || prIds.has(w));

    return [{ who: id ? (lanes.get(id) ?? id) : "?", kind, label }];
  });
}

function prStates(table: Table, { running, prStep, prDone }: History): PrState[] {
  const active = new Set(running.flatMap(namesOf));

  return table.prs.map((p) => {
    const isBuilding = active.has(p.id) || (prStep.has(p.id) && !prDone.has(p.id));

    return {
      id: p.id,
      state: isBuilding ? "active" : prDone.has(p.id) ? "done" : "todo",
      step: prStep.get(p.id) ?? 0,
    };
  });
}

export function derive(table: Table, rows: Row[]): View {
  const history = readHistory(table, rows);
  const tokens = laneTokens(table, history);

  return {
    version: table.version,
    total: table.units.length,
    done: table.units.filter((u) => history.done.has(u.id)).map((u) => u.id),
    tokens,
    ...idleLanes(table, history.done, new Set(tokens.map((t) => t.lane))),
    sides: sideTracks(table, history.running),
    prs: prStates(table, history),
  };
}
