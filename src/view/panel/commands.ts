/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The command of the view: its words, and what each does. */

import type { EngineInterface, On } from "claude-code";

import { SCREENS } from "../draw/scene";
import { closeView, redraw, showCompact, showScreen } from "./actions";
import { setAuto } from "./auto";
import { openView } from "./open";
import { demoSource, detectSource, runSource } from "./source";
import { PANE, panel } from "./state";

/** The skill of the plugin whose run the mod answers, so the command has the name of its others. */
const COMMAND = "version-rounds:view";

export const USAGE =
  "Usage: /version-rounds:view [units.json or impl-args.json or wf_id] [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view screen [flow|pr|lane] | /version-rounds:view auto on|off | /version-rounds:view off";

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

/**
 * Watches a round, a made-up one for the word demo, or shows the one watched again.
 *
 * @returns what the command says
 */
async function watch($: EngineInterface, first?: string, second?: string) {
  try {
    if (first === "demo") panel.source = await demoSource($, second);
    else if (!first && !panel.source) {
      const found = await detectSource($);
      if ("error" in found) return `${found.error} ${USAGE}`;
      panel.source = found.source;
    } else if (first?.startsWith("wf_")) {
      const found = await detectSource($, first);
      if ("error" in found) return found.error;
      panel.source = found.source;
    } else if (first) {
      const source = await runSource($, first, second);
      if (!source) return `No workflow journal was found for this directory. ${USAGE}`;
      panel.source = source;
    }
  } catch (error) {
    return `Could not read the round: ${error instanceof Error ? error.message : String(error)}`;
  }
  return await openView($);
}

export function registerCommand(on: On) {
  on("command.run", { command: COMMAND }, async ($, e) => {
    const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
    // each is called by its name: the engine follows `$` only into the functions it can name
    switch (first) {
      case "anim":
        return { text: await animate(second) };
      case "auto":
        return { text: await setAuto($, second) };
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
