/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The mod of the plugin: the view of a round, and the runners of its workflows. */

import type { Register } from "claude-code";

import { registerCommand } from "./panel/commands";
import { registerDrawing } from "./panel/render";
import { registerRunners } from "./runner/hooks";

export const register: Register = (on) => {
  registerRunners(on);
  registerCommand(on);
  registerDrawing(on);
};
