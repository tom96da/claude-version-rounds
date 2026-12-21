/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** How a unit of the graph looks: its state, and what the selection makes of it. */

import type { Unit } from "../../round/types";
import type { Scene } from "../scene";
import { BUSY, EDGE, HOT, mark, MUTED, OK, WARN } from "../theme";
import type { ColorOf } from "../theme";
import type { Stroke } from "./grid";
import type { selection } from "./links";

export type Look = { text: string; color: string; bold: boolean };

export function lookOf(
  s: Scene,
  id: string,
  chosen: ReturnType<typeof selection>,
  colorOf: ColorOf,
): Look {
  const token = s.view.tokens.find((t) => t.unit === id);
  const isDone = s.view.done.includes(id);
  const sign = isDone ? "✔" : token ? mark(s, token) : "·";
  const plain = isDone ? OK : token ? colorOf(token.lane) : MUTED;
  const marked =
    id === chosen.id
      ? HOT
      : chosen.needs.includes(id)
        ? WARN
        : chosen.unblocks.includes(id)
          ? BUSY
          : null;

  return {
    text: `${sign}${id}`,
    color: marked ?? plain,
    bold: marked !== null || token?.state === "run",
  };
}

/** The colour of a line within a lane, and of one across lanes. */
const [WITHIN, ACROSS] = [EDGE, "#414868"];

/** A link of the selected unit stands out in the colour of the unit at its other end. */
export function strokeOf(chosen: ReturnType<typeof selection>) {
  return (need: Unit, unit: Unit): Stroke => {
    if (unit.id === chosen.id) return { color: WARN, rank: 2 };
    if (need.id === chosen.id) return { color: BUSY, rank: 2 };

    return need.lane === unit.lane ? { color: WITHIN, rank: 1 } : { color: ACROSS, rank: 0 };
  };
}
