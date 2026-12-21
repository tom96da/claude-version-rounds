/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The lines of a drawing as elements of the surface, the first one with the buttons. */

import type { EngineInterface } from "claude-code";

import type { Run, Slot } from "../draw/scene";
import { closeView, scroll, select, showCompact, showScreen, toggleAnimation } from "./actions";
import { panel } from "./state";

/** Columns that the buttons at the right of the first line take. */
export const BUTTON_ROOM = 44;

type Elements = { Box: any; Text: any; Button: any };

/** The runs of a line between two columns. */
function between(runs: Run[], from: number, to: number) {
  let at = 0;

  return runs.flatMap((run) => {
    const chars = Array.from(run.text);
    const text = chars.slice(Math.max(0, from - at), Math.max(0, to - at)).join("");
    at += chars.length;

    return text ? [{ ...run, text }] : [];
  });
}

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

/** The hotkey, the mark and the step of each button that a drawing leaves room for. */
const SLOT_BUTTONS = {
  left: { hotkey: "h", label: "◀", step: -1 },
  right: { hotkey: "l", label: "▶", step: 1 },
  prev: { hotkey: "k", label: "prev", step: -1 },
  next: { hotkey: "j", label: "next", step: 1 },
};

/** A line with a button in each of its slots. */
function withButtons($: EngineInterface, ui: Elements, runs: Run[], slots: Slot[]) {
  const { Box, Text, Button } = ui;
  const parts: unknown[] = [];
  let from = 0;
  const text = (to: number) =>
    between(runs, from, to).map((run) => (
      <Text color={run.color} bold={run.bold} wrap="clip">
        {run.text}
      </Text>
    ));
  for (const slot of [...slots].sort((a, b) => a.col - b.col)) {
    const { hotkey, label, step } = SLOT_BUTTONS[slot.key];
    const isSelect = slot.key === "prev" || slot.key === "next";
    parts.push(
      text(slot.col),
      <Box width={slot.width}>
        <Button
          plain
          key={slot.key}
          hotkey={hotkey}
          label={label}
          onPress={() => (isSelect ? select($, step) : scroll($, step))}
        />
      </Box>,
    );
    from = slot.col + slot.width;
  }
  parts.push(text(Infinity));

  return <Box>{parts}</Box>;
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
      {!panel.isCompact && (
        <Button key="view" hotkey="v" label={panel.screen} onPress={() => showScreen($)} />
      )}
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

/** Every line of a drawing, the first with the buttons, and the others with those of their slots. */
export function drawing(
  $: EngineInterface,
  ui: Elements,
  lines: Run[][],
  cols: number,
  slots: Slot[],
) {
  const [first, ...others] = lines;

  return [
    topRow($, ui, first!, cols),
    ...others.map((runs, i) => {
      const here = slots.filter((slot) => slot.row === i + 1);

      return here.length ? withButtons($, ui, runs, here) : line(ui, runs);
    }),
  ];
}
