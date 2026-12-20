/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

import { Canvas } from "./canvas";
import { header } from "./header";
import type { Run, Scene } from "./scene";
import { mark, MUTED } from "./theme";
import type { ColorOf } from "./theme";

/** One line for each lane. */
export function list(s: Scene, colorOf: ColorOf): Run[][] {
  const { view } = s;
  const c = new Canvas(
    Math.max(40, s.cols),
    4 + view.tokens.length + view.waiting.length + view.queue.length,
  );
  header(c, s);
  let y = 3;
  for (const t of view.tokens)
    c.put(
      1,
      y++,
      `${mark(s, t)} ${t.lane} ${t.unit}  ${t.stage.toUpperCase()}`,
      colorOf(t.lane),
      t.state === "run",
    );
  for (const w of view.waiting)
    c.put(1, y++, `⏸ ${w.lane} ${w.unit} waits for ${w.on.join(" ")}`, MUTED);
  for (const q of view.queue) c.put(1, y++, `· ${q.lane} ${q.unit} queued`, MUTED);

  return c.runs();
}
