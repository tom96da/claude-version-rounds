/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The designs one under another, with how far each is through the stages. */

import type { DesignToken } from "../../round/design";
import { Canvas } from "../canvas";
import { footer } from "../footer";
import type { Run, Scene } from "../scene";
import { BUSY, EDGE, MUTED, OK, SPIN } from "../theme";
import type { ColorOf } from "../theme";
import { designHeader } from "./header";

const COLUMNS = ["write", "measure", "reconcile", "review", "fix", "ready"];
const TOP = 3;
const LAST = 8;
const LEAST = 11;

/** The mark of a design in a column: past, at it (running or not), or yet to come. */
function markOf(s: Scene, d: DesignToken, column: string) {
  const { steps } = s.designs!;
  const spin = s.isAnimated ? SPIN[s.frame % SPIN.length]! : "●";
  const at = (stage: DesignToken["stage"]) =>
    d.stage === stage ? (d.state === "run" ? spin : "○") : "";
  const later = d.stage === "review" || d.stage === "fix" || steps.reconcile !== "todo";
  switch (column) {
    case "write":
      return at("write") || "✔";
    case "measure":
      return at("measure") || (later || d.stage !== "write" ? "✔" : "·");
    case "reconcile":
      return steps.reconcile === "done" ? "✔" : steps.reconcile === "run" ? spin : "·";
    case "review":
      return at("review") || (d.round > 0 || d.stage === "fix" ? "✔" : "·");
    case "fix":
      return at("fix") || "·";
    default:
      return steps.units === "todo" ? "·" : "✔";
  }
}

export function designTable(s: Scene, colorOf: ColorOf): Run[][] {
  const view = s.designs!;
  const files = Math.min(30, Math.max(6, ...view.designs.map((d) => d.file.length)));
  const c = new Canvas(s.cols, TOP + view.designs.length + 8);
  designHeader(c, s);
  const stages = 14 + files;
  const step = Math.max(LEAST, Math.floor((s.cols - 2 - stages - LAST) / (COLUMNS.length - 1)));
  c.box(0, TOP, c.w, view.designs.length + 3, "DESIGNS", MUTED, false);
  c.put(4, TOP + 1, "file", MUTED);
  COLUMNS.forEach((name, i) => c.put(stages + i * step, TOP + 1, name, MUTED));
  view.designs.forEach((d, i) => {
    const y = TOP + 2 + i;
    const color = colorOf(d.letter);
    c.put(2, y, d.letter, color, true);
    c.put(4, y, d.file.slice(0, files), EDGE);
    COLUMNS.forEach((name, k) => {
      const sign = markOf(s, d, name);
      const text = sign === "✔" || sign === "·" ? sign : `${sign} ${d.detail}`.trimEnd();
      c.put(
        stages + k * step,
        y,
        text,
        sign === "✔" ? OK : sign === "·" ? MUTED : BUSY,
        sign !== "✔" && sign !== "·",
      );
    });
  });
  const last = footer(c, s, TOP + view.designs.length + 3, colorOf);

  return c.runs().slice(0, last + 1);
}
