/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Reads the rows of a journal into what happened to each unit and PR. */

import type { Row } from "./journal";
import { namesOf, PR_STEP, PREPARE, UNIT_STAGE, verbOf } from "./labels";
import type { Stage, Table } from "./types";

/** The latest call of a unit that put it somewhere. */
export type Last = {
  lane: string;
  unit: string;
  stage?: Stage;
  isEnded: boolean;
  round: number;
  at: number;
};

export type History = {
  /** The labels of the calls that have not ended. */
  running: string[];
  done: Set<string>;
  latest: Map<string, Last>;
  prStep: Map<string, number>;
  prDone: Set<string>;
};

type Call = { label: string; type: string; at: number };

const isRecord = (label: string) => {
  const words = label.split(" ");

  return words[0] === "record" || (words[0] === "batch" && words.includes("record"));
};

function notePr(history: History, id: string, { label, type }: Call) {
  const verb = verbOf(label);
  const pointed = verb === "point" && !label.split(" ").includes("before");
  if (verb in PR_STEP && (verb !== "point" || pointed)) history.prStep.set(id, PR_STEP[verb]!);
  if (pointed && type === "result") history.prDone.add(id);
}

function noteUnit(history: History, id: string, lane: string, { label, type, at }: Call) {
  if (type === "result" && isRecord(label)) history.done.add(id);
  const verb = verbOf(label);
  const stage = isRecord(label) ? "record" : UNIT_STAGE[verb];
  const before = history.latest.get(id);
  const fresh = { lane, unit: id, isEnded: false, at };
  if (stage && type === "started") {
    const round = verb === "review" ? Number(label.split(" ").at(-1)) || 1 : (before?.round ?? 1);
    history.latest.set(id, { ...fresh, stage, round });
  } else if (stage && type === "result" && before?.stage === stage) {
    before.isEnded = true;
    before.at = at;
  } else if (PREPARE.has(verb) && !before?.stage) history.latest.set(id, { ...fresh, round: 1 });
}

export function readHistory(table: Table, rows: Row[]): History {
  const lanes = new Map(table.units.map((u) => [u.id, u.lane]));
  const prIds = new Set(table.prs.map((p) => p.id));
  const history: History = {
    running: [],
    done: new Set(table.done),
    latest: new Map(),
    prStep: new Map(),
    prDone: new Set(table.donePrs),
  };
  const open = new Map<string, string>();
  const labels = new Map<string, string>();
  rows.forEach((row, at) => {
    if (row.type === "started" && row.key && row.label) {
      labels.set(row.key, row.label);
      open.set(row.key, row.label);
    } else if (row.key) open.delete(row.key);
    const label = row.key ? labels.get(row.key) : undefined;
    if (!label) return;
    const id = namesOf(label).find((w) => lanes.has(w) || prIds.has(w));
    if (!id) return;
    const call = { label, type: row.type, at };
    if (prIds.has(id)) notePr(history, id, call);
    else noteUnit(history, id, lanes.get(id)!, call);
  });
  history.running = [...open.values()];

  return history;
}
