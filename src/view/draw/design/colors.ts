/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The colour of each design of a round. */

import type { Scene } from "../scene";
import { LANE_COLORS } from "../theme";
import type { ColorOf } from "../theme";

/** Gives each design a colour of its own, by the order of the letters. */
export function designColors(s: Scene): ColorOf {
  const letters = (s.designs?.designs ?? []).map((d) => d.letter).sort();

  return (letter) => LANE_COLORS[Math.max(0, letters.indexOf(letter)) % LANE_COLORS.length]!;
}
