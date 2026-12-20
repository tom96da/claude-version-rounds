/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The lines of a drawing as elements of the surface, the first one with the buttons. */

import type { EngineInterface } from "claude-code";

import type { Run } from "../draw/scene";
import { closeView, showCompact, toggleAnimation } from "./actions";
import { panel } from "./state";

/** Columns that the buttons at the right of the first line take. */
export const BUTTON_ROOM = 34;

type Elements = { Box: any; Text: any; Button: any };

/** One line of the drawing. */
function line({ Box, Text }: Elements, runs: Run[]) {
  return (
    <Box>
      {runs.map((run) => (
        <Text color={run.color} bold={run.bold} wrap="clip">
          {run.text}
        </Text>
      ))}
    </Box>
  );
}

/** The first line of the view, cut short of the buttons that stand at its right end. */
export function topRow($: EngineInterface, ui: Elements, runs: Run[], cols: number) {
  const { Box, Button } = ui;
  let room = cols - BUTTON_ROOM;
  const shown = runs.flatMap((run) => {
    const text = Array.from(run.text).slice(0, Math.max(0, room)).join("");
    room -= text.length;

    return text ? [{ ...run, text }] : [];
  });

  return (
    <Box gap={1}>
      {line(ui, shown)}
      <Button
        key="compact"
        hotkey="c"
        label={panel.isCompact ? "expand" : "compact"}
        onPress={() => showCompact($, !panel.isCompact)}
      />
      <Button key="anim" hotkey="a" label="anim" onPress={() => toggleAnimation($)} />
      <Button key="close" hotkey="x" label="close" onPress={() => closeView($)} />
    </Box>
  );
}

/** Every line of a drawing, the first with the buttons. */
export function drawing($: EngineInterface, ui: Elements, lines: Run[][], cols: number) {
  const [first, ...others] = lines;

  return [topRow($, ui, first!, cols), ...others.map((runs) => line(ui, runs))];
}
