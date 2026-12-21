/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The command of the view: its words, and what each does. */

import { update } from "claude-code";
import type { EngineInterface, On } from "claude-code";

import { SCREENS } from "../draw/scene";
import { closeView, redraw, showCompact, showScreen } from "./actions";
import { refresh, startTicker } from "./refresh";
import { demoSource, runSource } from "./source";
import { frameAtom, PANE, panel, reset } from "./state";

/** The skill of the plugin whose run the mod answers, so the command has the name of its others. */
const COMMAND = "version-rounds:view";

export const USAGE =
  "Usage: /version-rounds:view <units.json or impl-args.json> [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view screen [flow|pr|lane] | /version-rounds:view off";

async function animate(value: string | undefined) {
  panel.isAnimated = value !== "off";

  return `Animation ${panel.isAnimated ? "on" : "off"}.`;
}

async function compact($: EngineInterface, value: string | undefined) {
  const isCompact = value !== "off";
  if (!panel.source) {
    panel.isCompact = isCompact;

    return `Run /version-rounds:view first. ${USAGE}`;
  }
  await showCompact($, isCompact);

  return isCompact
    ? "Only the first line shows, above the prompt."
    : "The whole view shows above the prompt.";
}

async function moveTo($: EngineInterface, value: string | undefined) {
  panel.place = value === "pane" ? "pane" : "band";
  panel.isCompact = false;
  await $.ui.close({ id: PANE });

  return `The view opens ${panel.place === "band" ? "above the prompt" : "in a pane"}. Run /version-rounds:view again.`;
}

async function resize($: EngineInterface, value: string | undefined) {
  const rows = Number(value);
  panel.height = rows > 0 ? Math.floor(rows) : value === "full" ? Infinity : null;
  await $.ui.close({ id: PANE });
  const said =
    panel.height === null
      ? "the default height"
      : panel.height === Infinity
        ? "all the rows there are"
        : `${panel.height} rows`;

  return `The view takes ${said}. Run /version-rounds:view again.`;
}

async function reshape($: EngineInterface, value: string | undefined) {
  panel.isSquare = value !== "full";
  await redraw($);

  return `The view is ${panel.isSquare ? "square" : "as large as the pane"}.`;
}

async function switchTo($: EngineInterface, value: string | undefined) {
  const screen = SCREENS.find((x) => x === value);
  if (value && !screen) return `The screens are ${SCREENS.join(", ")}.`;
  await showScreen($, screen);

  return `The view shows the ${panel.screen} screen.`;
}

async function off($: EngineInterface) {
  await closeView($);

  return "The view is closed.";
}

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
 * Watches a round, a made-up one for the word demo, or shows the one watched again.
 *
 * @returns what the command says
 */
async function watch($: EngineInterface, first?: string, second?: string) {
  try {
    if (first === "demo") panel.source = await demoSource($, second);
    else if (first) {
      const source = await runSource($, first, second);
      if (!source) return `No workflow journal was found for this directory. ${USAGE}`;
      panel.source = source;
    } else if (!panel.source) return USAGE;
  } catch (error) {
    return `Could not read the round: ${error instanceof Error ? error.message : String(error)}`;
  }
  reset();
  await refresh($, 0);
  await update($, frameAtom, () => 0);
  if (panel.place === "pane" && !panel.isCompact) await openPane($);
  startTicker($);
  const { journal } = panel.source!;

  return journal ? `Watching ${journal}` : "Demo of a made-up round.";
}

export function registerCommand(on: On) {
  on("command.run", { command: COMMAND }, async ($, e) => {
    const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
    // each is called by its name: the engine follows `$` only into the functions it can name
    switch (first) {
      case "anim":
        return { text: await animate(second) };
      case "compact":
        return { text: await compact($, second) };
      case "place":
        return { text: await moveTo($, second) };
      case "height":
        return { text: await resize($, second) };
      case "screen":
        return { text: await switchTo($, second) };
      case "shape":
        return { text: await reshape($, second) };
      case "off":
        return { text: await off($) };
      default:
        return { text: await watch($, first, second) };
    }
  });
}
