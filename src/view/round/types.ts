/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The units table of a round and what the view shows of the round. */

export type Unit = {
  id: string;
  lane: string;
  needs: string[];
  /** Units that finish first without a need of their code. */
  after?: string[];
  title: string;
};
export type Pr = { id: string; units: string[]; branch?: string };
export type Table = {
  version: string;
  units: Unit[];
  prs: Pr[];
  done: string[];
  donePrs: string[];
  /** The lanes in progress at once; 4 when the input does not say. */
  maxLanes?: number;
};

export type Stage = "implement" | "commit" | "review" | "fix" | "checks" | "record";
/**
 * Where a lane is. It runs in a stage while an agent of that stage works for it. It moves to a
 * stage while the next step is certain and not yet started. It waits in a stage for an answer, or
 * while the next step is open.
 */
export type Token = {
  lane: string;
  unit: string;
  stage: Stage;
  state: "run" | "move" | "wait";
  round: number;
  /** A moving lane: where it comes from. */
  from?: Stage | "queue";
  /** A waiting lane: what it waits for, when a call says so. */
  wait?: string;
};
export type Side = { who: string; kind: "decide" | "recover"; label: string };
export type PrState = { id: string; state: "done" | "active" | "todo"; step: number };

export type View = {
  version: string;
  total: number;
  done: string[];
  tokens: Token[];
  queue: { lane: string; unit: string }[];
  waiting: { lane: string; unit: string; on: string[] }[];
  doneByLane: { lane: string; units: string[] }[];
  sides: Side[];
  prs: PrState[];
};
