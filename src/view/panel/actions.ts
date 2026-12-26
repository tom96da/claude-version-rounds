/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the commands and the buttons both do. */

import { update } from "claude-code";
import type { EngineInterface } from "claude-code";

import { DESIGN_SCREENS, SCREENS } from "../draw/scene";
import type { Screen } from "../draw/scene";
import { startTicker, stop } from "./refresh";
import { frameAtom, PANE, panel } from "./state";

/** Has the view drawn again with what stands now. */
export async function redraw($: EngineInterface) {
  await update($, frameAtom, (frame) => frame + 1);
}

/** Shows the first line alone above the prompt, or the whole view there again. */
export async function showCompact($: EngineInterface, isCompact: boolean) {
  panel.isCompact = isCompact;
  if (isCompact) {
    // the place is set before the pane closes, so the closing does not stop the clock
    panel.place = "band";
    await $.ui.close({ id: PANE });
  }
  startTicker($);
  await redraw($);
}

export async function closeView($: EngineInterface) {
  stop();
  panel.source = null;
  await $.ui.close({ id: PANE });
  await redraw($);
}

export async function toggleAnimation($: EngineInterface) {
  panel.isAnimated = !panel.isAnimated;
  await redraw($);
}

/** Shows the next screen: the loop, the PRs, the lanes. */
export async function showScreen($: EngineInterface, screen?: Screen) {
  const screens: readonly Screen[] = panel.source?.kind === "design" ? DESIGN_SCREENS : SCREENS;
  const next = screens[(screens.indexOf(panel.screen) + 1) % screens.length]!;
  panel.screen = screen ?? next;
  await redraw($);
}

/** Selects the unit a number of steps along the order of the units. */
export async function select($: EngineInterface, step: number) {
  panel.selected += step;
  await redraw($);
}

/** Moves the lane graph a number of columns, not left of its first one. */
export async function scroll($: EngineInterface, columns: number) {
  panel.pan = Math.max(0, panel.pan + columns);
  await redraw($);
}
