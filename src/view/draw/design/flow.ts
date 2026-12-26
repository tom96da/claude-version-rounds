/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The stages of a design round as boxes, with the designs that are in each of them. */

import type { DesignStage, DesignToken, StepState } from "../../round/design";
import { Canvas } from "../canvas";
import type { Point } from "../canvas";
import { footer } from "../footer";
import type { Run, Scene } from "../scene";
import { BUSY, EDGE, MUTED, OK, SPIN } from "../theme";
import type { ColorOf } from "../theme";
import { designHeader, stepMark } from "./header";

const GAP = 6;
const TOP = 3;

type Place = { name: string; x: number; y: number; w: number; h: number };

/** One box of the first row for a stage that each design goes through. */
function stageBox(c: Canvas, s: Scene, at: Place, stage: DesignStage, colorOf: ColorOf) {
  const here = s.designs!.designs.filter((d) => d.stage === stage);
  const running = here.filter((d) => d.state === "run").length;
  const title = running ? `${at.name} · ${running} running` : at.name;
  c.box(at.x, at.y, at.w, at.h, title, running ? BUSY : MUTED, running > 0);
  here.slice(0, at.h - 2).forEach((d: DesignToken, i) => {
    const isRun = d.state === "run";
    const sign = isRun ? (s.isAnimated ? SPIN[(s.frame + i) % SPIN.length]! : "●") : "○";
    const x = c.put(
      at.x + 2,
      at.y + 1 + i,
      `${sign} ${d.letter}  `,
      isRun ? colorOf(d.letter) : MUTED,
      isRun,
    );
    c.put(x, at.y + 1 + i, d.detail, MUTED);
  });
}

/** One box for a stage that stands for all the designs. */
function stepBox(c: Canvas, s: Scene, at: Place, state: StepState, lines: string[]) {
  const color = state === "run" ? BUSY : state === "done" ? OK : MUTED;
  c.box(at.x, at.y, at.w, at.h, at.name, color, state === "run");
  c.put(
    at.x + 2,
    at.y + 1,
    `${stepMark(state)} ${state === "run" ? "running" : state === "done" ? "done" : "waits"}`,
    color,
    state === "run",
  );
  lines.slice(0, at.h - 3).forEach((l, i) => c.put(at.x + 2, at.y + 2 + i, l, MUTED));
}

export function designFlow(s: Scene, colorOf: ColorOf): Run[][] {
  const view = s.designs!;
  const width = Math.max(14, Math.floor((s.cols - 4 * GAP) / 5));
  const height = Math.max(5, Math.min(12, Math.floor((s.rows - TOP - 12) / 2)));
  const col = (i: number) => i * (width + GAP);
  const first: Place[] = ["WRITE", "MEASURE", "RECONCILE", "REVIEW", "FIX"].map((name, i) => ({
    name,
    x: col(i),
    y: TOP,
    w: width,
    h: height,
  }));
  const second: Place[] = ["UNITS", "WHOLE REVIEW"].map((name, i) => ({
    name,
    x: col(i),
    y: TOP + height + 3,
    w: width,
    h: Math.min(height, 5),
  }));
  const c = new Canvas(s.cols, TOP + height + 3 + 5 + 4);
  designHeader(c, s);
  const arrow = (a: Place, b: Place) =>
    c.path(
      [
        [a.x + a.w, a.y + 1],
        [b.x - 1, b.y + 1],
      ],
      EDGE,
    );
  for (let i = 0; i < 3; i++) arrow(first[i]!, first[i + 1]!);
  // the review and the fix go to and fro
  c.path(
    [
      [first[3]!.x + first[3]!.w, TOP + 1],
      [first[4]!.x - 1, TOP + 1],
    ],
    EDGE,
  );
  c.path(
    [
      [first[4]!.x - 1, TOP + 2],
      [first[3]!.x + first[3]!.w, TOP + 2],
    ],
    EDGE,
  );
  arrow(second[0]!, second[1]!);
  const down: Point[] = [
    [first[4]!.x + Math.floor(width / 2), TOP + height],
    [first[4]!.x + Math.floor(width / 2), TOP + height + 1],
    [second[0]!.x + Math.floor(width / 2), TOP + height + 1],
    [second[0]!.x + Math.floor(width / 2), second[0]!.y - 1],
  ];
  c.path(down, EDGE);
  (["write", "measure", "review", "fix"] as const).forEach((stage, i) =>
    stageBox(c, s, first[[0, 1, 3, 4][i]!]!, stage, colorOf),
  );
  stepBox(c, s, first[2]!, view.steps.reconcile, ["all designs together"]);
  stepBox(c, s, second[0]!, view.steps.units, ["the units table"]);
  stepBox(c, s, second[1]!, view.steps.whole, ["all designs together"]);
  const last = footer(c, s, second[0]!.y + second[0]!.h, colorOf);

  return c.runs().slice(0, last + 1);
}
