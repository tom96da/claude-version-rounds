/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The lines under the diagram: the side tracks and the stage of the PR under way. */

import { PR_STEPS } from "../round/labels";
import type { Canvas } from "./canvas";
import type { Scene } from "./scene";
import { BUSY, EDGE, HOT, MUTED, OK, SPIN, WARN } from "./theme";
import type { ColorOf } from "./theme";

const spinner = (s: Scene) => (s.isAnimated ? SPIN[s.frame % SPIN.length]! : "●");

/** The decisions and recoveries under way, one line each. */
function sideTracks(c: Canvas, s: Scene, from: number, colorOf: ColorOf) {
  const sides = s.designs ? s.designs.sides : s.view.sides;
  const spin = spinner(s);
  let sy = from;
  // a design round has no recovery role
  for (const kind of s.designs ? (["decide"] as const) : (["decide", "recover"] as const)) {
    const items = sides.filter((x) => x.kind === kind);
    const name = kind === "decide" ? "DECIDE  " : "RECOVERY";
    let x = c.put(
      1,
      sy,
      name,
      items.length ? (kind === "recover" ? WARN : BUSY) : MUTED,
      items.length > 0,
    );
    if (!items.length) c.put(x + 2, sy, "none", MUTED);
    for (const item of items)
      x = c.put(x + 2, sy, `${spin} ${item.who} (${item.label})`, colorOf(item.who), true);
    sy++;
  }

  return sy;
}

function prStage(c: Canvas, s: Scene, sy: number) {
  const { view } = s;
  const spin = spinner(s);
  const active = view.prs.find((p) => p.state === "active");
  let x = c.put(1, sy, "PR STAGE  ", active ? HOT : MUTED, true);
  PR_STEPS.forEach((step, i) => {
    const on = active?.step === i;
    x = c.put(
      x,
      sy,
      on ? `[ ${spin} ${step.toUpperCase()} ]` : step.toUpperCase(),
      on ? BUSY : active && i < active.step ? OK : MUTED,
      on,
    );
    if (i < PR_STEPS.length - 1) x = c.put(x, sy, " ──▶ ", EDGE);
  });
  if (active) c.put(x + 3, sy, active.id, BUSY, true);
  if (s.note) c.put(c.w - s.note.length - 1, sy, s.note, MUTED);
}

/** Draws the lines from a row on, and returns the row of the last one. */
export function footer(c: Canvas, s: Scene, from: number, colorOf: ColorOf) {
  const sy = sideTracks(c, s, from, colorOf);
  if (s.designs) return sy - 1;
  prStage(c, s, sy);

  return sy;
}
