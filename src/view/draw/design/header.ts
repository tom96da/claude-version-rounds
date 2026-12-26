/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The first two lines of a design round: the progress, and its stages with their marks. */

import { DESIGN_STAGES } from "../../round/design";
import type { StepState } from "../../round/design";
import type { Canvas } from "../canvas";
import type { Scene } from "../scene";
import { BUSY, EDGE, HALF, HOT, MUTED, OK } from "../theme";

/** The names of the stages, as the second line shows them. */
const NAMES = ["WRITE", "MEASURE", "RECONCILE", "REVIEW", "FIX", "UNITS", "WHOLE REVIEW"];

export function designHeader(c: Canvas, s: Scene) {
  const view = s.designs!;
  const last = DESIGN_STAGES.length;
  const width = Math.max(10, Math.min(60, c.w - 60 - (s.reserved ?? 0)));
  const filled = Math.round(((view.now + (view.steps.whole === "done" ? 1 : 0)) / last) * width);
  let x = c.put(1, 0, `${view.version}  DESIGN  `, HOT, true);
  x = c.put(x, 0, "█".repeat(filled), OK);
  x = c.put(x, 0, "░".repeat(width - filled), MUTED);
  x = c.put(x, 0, `  ${view.designs.length} designs  at ${NAMES[view.now]}`, HOT, true);
  c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);
  x = 1;
  NAMES.forEach((name, i) => {
    const isNow = i === view.now && view.steps.whole !== "done";
    const isPast = i < view.now || (i === view.now && !isNow);
    const sign = isPast
      ? "✔"
      : isNow
        ? s.isAnimated
          ? HALF[Math.floor(s.frame / 3) % 4]!
          : "◐"
        : "·";
    x = c.put(x, 1, `${name} ${sign}   `, isPast ? OK : isNow ? BUSY : MUTED, isNow);
  });
}

/** The mark of a stage that stands for all the designs. */
export const stepMark = (state: StepState) =>
  state === "done" ? "✔" : state === "run" ? "●" : "·";
