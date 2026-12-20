/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the commands and the buttons both do. */

import { update } from "claude-code";
import type { EngineInterface } from "claude-code";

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
