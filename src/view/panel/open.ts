/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Opens the view of the round that the panel watches. */

import { update } from "claude-code";
import type { EngineInterface } from "claude-code";

import { refresh, startTicker } from "./refresh";
import { frameAtom, PANE, panel, reset } from "./state";

/** Opens the pane of the view, as high as was asked for. */
async function openPane($: EngineInterface) {
  const { height } = panel;
  await $.ui.open({
    id: PANE,
    title: "Round",
    focus: true,
    closeOnEscape: true,
    ...(height !== null && height !== Infinity
      ? { rows: height, columns: height * 2 }
      : { placement: "full" as const }),
  });
}

/**
 * Shows the round of `panel.source` from its start, and keeps it up to date.
 *
 * @returns what the command says
 */
export async function openView($: EngineInterface) {
  reset();
  await refresh($, 0);
  await update($, frameAtom, () => 0);
  if (panel.place === "pane" && !panel.isCompact) await openPane($);
  startTicker($);
  const { journal } = panel.source!;

  return journal ? `Watching ${journal}` : "Demo of a made-up round.";
}
