/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Opens the view by itself when a round of the plugin starts, if the owner asked for it. */

import type { EngineInterface } from "claude-code";

import { openView } from "./open";
import { detectSource } from "./source";
import { panel } from "./state";

/** The stored word for the setting; it stays across sessions. */
const KEY = "auto";

/** Turns the opening on or off, or says which it is. */
export async function setAuto($: EngineInterface, value: string | undefined) {
  if (value === "on" || value === "off") {
    await $.store.set("auto", value);
    panel.auto = value === "on";
  }
  const is = (await $.store.get("auto")) === "on";

  return `A round of the plugin ${is ? "opens the view when it starts" : "does not open the view by itself"} (${KEY} ${is ? "on" : "off"}).`;
}

/** Looks for the round that goes on, until the view shows one. */
export async function tryOpen($: EngineInterface) {
  if (panel.source || (await $.store.get("auto")) !== "on") return;
  try {
    const found = await detectSource($);
    if ("error" in found) return;
    panel.source = found.source;
    await openView($);
  } catch {
    panel.source = null;
  }
}
