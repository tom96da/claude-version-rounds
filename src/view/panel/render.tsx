/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Draws the view in its pane or in the band above the prompt. */

import { read } from "claude-code";
import type { On } from "claude-code";

import { draw, frameOf, headline, slotsOf } from "../draw/index";
import { USAGE } from "./commands";
import { BUTTON_ROOM, drawing, topRow } from "./lines";
import { stop } from "./refresh";
import { sceneOf } from "./scene";
import { frameAtom, PANE, panel } from "./state";

/** The rows of the band when no height is set: off the fullscreen layout it may take the whole terminal. */
const BAND_ROWS = 36;

export function registerDrawing(on: On) {
  on("ui.close", async ($, e, next) => {
    if (e.id === PANE && panel.place === "pane") stop();

    return next(e);
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    const frame = await read($, frameAtom);
    const { source, view, height } = panel;
    if (!source || !view) return <Text dimColor>{USAGE}</Text>;

    const room = height !== null && height !== Infinity ? height : e.props.scroll.bodyRows;
    const size = frameOf(e.props.bodyColumns, Math.max(20, room), panel.isSquare);
    const scene = {
      ...sceneOf(source, view, size.cols, size.rows, frame),
      reserved: BUTTON_ROOM,
      note: `${e.props.bodyColumns}x${e.props.scroll.bodyRows}`,
    };

    return (
      <Box flexDirection="column" paddingLeft={Math.floor((e.props.bodyColumns - size.cols) / 2)}>
        {drawing($, { Box, Text, Button }, draw(scene), size.cols, slotsOf(scene))}
      </Box>
    );
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const frame = await read($, frameAtom);
    const { source, view } = panel;
    if (panel.place !== "band" || !source || !view || e.props.hasSurvey) return next(e);

    const { Box, Text, Button } = $.ui.resolve(e);
    const cols = e.props.bodyColumns;
    if (panel.isCompact) {
      const scene = { ...sceneOf(source, view, cols, 1, frame), reserved: BUTTON_ROOM };

      return topRow($, { Box, Text, Button }, headline(scene), cols);
    }
    // the band is shared: leave rows for the other plugins and for the info line
    const rows = Math.max(8, Math.min(panel.height ?? BAND_ROWS, e.props.maxRows - 3));
    const scene = {
      ...sceneOf(source, view, cols, rows, frame),
      reserved: BUTTON_ROOM,
      note: `${cols}x${e.props.maxRows}`,
    };

    return (
      <Box flexDirection="column">
        {drawing($, { Box, Text, Button }, draw(scene), cols, slotsOf(scene))}
      </Box>
    );
  });
}
