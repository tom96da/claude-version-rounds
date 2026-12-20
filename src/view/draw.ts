/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Draws the round as one state diagram on a grid of characters. */

import { PR_STEPS } from "./model";
import type { Stage, Token, View } from "./model";

export type Run = { text: string; color?: string; bold?: boolean };
export type Node = Stage | "queue" | "done";
export type Pulse = { lane: string; from: Node; to: Node; at: number };
export type Scene = {
  view: View;
  cols: number;
  rows: number;
  frame: number;
  isAnimated: boolean;
  elapsed: string;
  pulses: Pulse[];
  /** Frame at which a unit was seen to finish. */
  fresh: Map<string, number>;
  /** How long a lane has been in its state, in words. */
  age: Map<string, string>;
  titles: Map<string, string>;
  /** Columns at the right of the first line that stay free, for the buttons. */
  reserved?: number;
  /** A short word at the right end of the last line, such as the size of the place drawn in. */
  note?: string;
};

const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const HALF = "◐◓◑◒";
const LANE_COLORS = [
  "#7aa2f7",
  "#9ece6a",
  "#e0af68",
  "#bb9af7",
  "#7dcfff",
  "#f7768e",
  "#73daca",
  "#ff9e64",
];
const MUTED = "#565f89";
const EDGE = "#737aa2";
const HOT = "#ffffff";
const WARN = "#f7768e";
const OK = "#9ece6a";
/** The cells from one moving dot to the next on an arrow. */
const DOT_GAP = 3;
export const PULSE_FRAMES = 12;
export const FRESH_FRAMES = 40;

type Cell = { ch: string; color?: string; bold?: boolean };
type Point = [number, number];

class Canvas {
  cells: Cell[][];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: " " })));
  }
  put(x: number, y: number, text: string, color?: string, bold?: boolean) {
    const row = this.cells[y];
    if (!row) return x;
    for (const ch of text) {
      if (x >= 0 && x < this.w) row[x] = { ch, color, bold };
      x++;
    }

    return x;
  }
  box(x: number, y: number, w: number, h: number, title: string, color: string, bold: boolean) {
    this.put(x, y, `╭${"─".repeat(w - 2)}╮`, color, bold);
    for (let i = 1; i < h - 1; i++) {
      this.put(x, y + i, "│", color, bold);
      this.put(x + w - 1, y + i, "│", color, bold);
    }
    this.put(x, y + h - 1, `╰${"─".repeat(w - 2)}╯`, color, bold);
    this.put(
      x + Math.max(2, Math.floor((w - title.length - 2) / 2)),
      y,
      ` ${title} `,
      bold ? HOT : color,
      true,
    );
  }
  /** Draws a path of straight legs with an arrow head, and returns its cells in order. */
  path(points: Point[], color: string): Point[] {
    const out: Point[] = [];
    for (let i = 1; i < points.length; i++) {
      let [x, y] = points[i - 1]!;
      const [tx, ty] = points[i]!;
      const dx = Math.sign(tx - x);
      const dy = Math.sign(ty - y);
      while (x !== tx || y !== ty) {
        out.push([x, y]);
        x += dx;
        y += dy;
      }
    }
    out.push(points.at(-1)!);
    out.forEach(([x, y], i) => {
      const [px, py] = out[i - 1] ?? [x, y];
      const [nx, ny] = out[i + 1] ?? [x, y];
      const h = px !== x || nx !== x;
      const v = py !== y || ny !== y;
      let ch = v && !h ? "│" : "─";
      if (h && v) {
        const left = px < x || nx < x;
        const up = py < y || ny < y;
        ch = up ? (left ? "╯" : "╰") : left ? "╮" : "╭";
      }
      if (i === out.length - 1) ch = x > px ? "▶" : x < px ? "◀" : y > py ? "▼" : "▲";
      const under = this.cells[y]?.[x]?.ch;
      if (!h !== !v && (under === "─" || under === "│") && under !== ch) ch = "┼";
      this.put(x, y, ch, color);
    });

    return out;
  }
  runs(): Run[][] {
    return this.cells.map((row) => {
      const runs: Run[] = [];
      for (const c of row) {
        const last = runs.at(-1);
        if (last && last.color === c.color && last.bold === c.bold) last.text += c.ch;
        else runs.push({ text: c.ch, color: c.color, bold: c.bold });
      }

      return runs;
    });
  }
}

function header(c: Canvas, s: Scene) {
  const { view, frame } = s;
  let x = c.put(1, 0, `${view.version}  IMPLEMENT  `, HOT, true);
  const width = Math.max(10, Math.min(80, c.w - 56 - (s.reserved ?? 0)));
  const cellsPer = width / Math.max(1, view.total);
  const filled = Math.round(view.done.length * cellsPer);
  const newest = [...s.fresh.values()].filter((at) => frame - at < FRESH_FRAMES);
  const growing = Math.min(filled, Math.round(newest.length * cellsPer));
  for (let i = 0; i < width; i++) {
    if (i >= filled) x = c.put(x, 0, "░", MUTED);
    else if (s.isAnimated && i >= filled - growing) {
      // cells just gained are dots that thin out to the right and twinkle
      const t = (i - (filled - growing) + 1) / growing;
      const dots = 8 - Math.round(5 * t);
      let mask = 0;
      for (let k = 0, b = (i * 5 + Math.floor((frame + i) / 3)) % 8; k < dots; k++)
        mask |= 1 << ((b + k * 3) % 8);
      x = c.put(x, 0, String.fromCharCode(0x2800 + mask), OK, true);
    } else x = c.put(x, 0, "█", OK);
  }
  x = c.put(x, 0, `  ${view.done.length}/${view.total} units`, HOT, true);
  c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);

  x = 1;
  for (const p of view.prs) {
    const mark =
      p.state === "done"
        ? "✔"
        : p.state === "active"
          ? s.isAnimated
            ? HALF[Math.floor(frame / 3) % 4]!
            : "◐"
          : "·";
    const color = p.state === "done" ? OK : p.state === "active" ? "#e0af68" : MUTED;
    x = c.put(x, 1, `${p.id} ${mark}   `, color, p.state === "active");
  }
}

/** The first line alone: the version, the progress and the time. */
export function headline(s: Scene): Run[] {
  const c = new Canvas(s.cols, 1);
  header(c, s);

  return c.runs()[0]!;
}

export function draw(s: Scene): Run[][] {
  const lanes = [
    ...new Set(
      [...s.view.tokens, ...s.view.queue, ...s.view.waiting, ...s.view.doneByLane].map(
        (t) => t.lane,
      ),
    ),
  ].sort();
  const colorOf = (lane: string) =>
    LANE_COLORS[Math.max(0, lanes.indexOf(lane)) % LANE_COLORS.length]!;

  return s.cols < 90 || s.rows < 26 ? list(s, colorOf) : diagram(s, colorOf);
}

/**
 * The columns and rows to draw in. A square looks square when it has half as many rows as
 * columns, since a cell is about twice as high as wide. A short pane narrows the square, but not
 * below the width that the diagram needs.
 */
export function frameOf(cols: number, rows: number, isSquare: boolean) {
  if (!isSquare) return { cols, rows };
  const high = Math.min(rows, Math.floor(cols / 2));

  return { cols: Math.min(cols, Math.max(high * 2, 100)), rows: high };
}

/** A terminal too small for the diagram gets one line for each lane. */
function list(s: Scene, colorOf: (lane: string) => string): Run[][] {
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

const mark = (s: Scene, t: Token) =>
  t.state !== "run" ? "○" : s.isAnimated ? SPIN[(s.frame + t.lane.length) % SPIN.length]! : "●";

function diagram(s: Scene, colorOf: (lane: string) => string): Run[][] {
  const { view, frame } = s;
  const c = new Canvas(s.cols, s.rows);
  const side = Math.max(18, Math.min(30, Math.floor(s.cols * 0.17)));
  const gap = 7;
  const mid = Math.floor((s.cols - 2 * side - 3 * gap) / 2);
  // a low view, as in the band above the prompt, has shorter gaps and boxes
  const isLow = s.rows < 34;
  const vg = isLow ? 2 : 3;
  const top = 3;
  // the side tracks and the PR stage: three lines, and one row left under them
  const bottom = 4;
  const bh = Math.max(
    isLow ? 5 : 6,
    Math.min(16, Math.floor((s.rows - top - bottom - 2 * vg) / 3)),
  );
  const x1 = side + gap;
  const x2 = x1 + mid + gap;
  const x3 = s.cols - side;
  const [y0, y1, y2] = [top, top + bh + vg, top + 2 * (bh + vg)];
  const tall = 3 * bh + 2 * vg;

  header(c, s);

  const at: Record<Stage, Point> = {
    implement: [x1, y0],
    commit: [x2, y0],
    record: [x1, y1],
    review: [x2, y1],
    checks: [x1, y2],
    fix: [x2, y2],
  };
  const cx = (x: number, part: number) => x + Math.floor(mid * part);
  const half = Math.floor(bh / 2);
  // the row on which the path of a passed review turns to the checks, above the arrow head
  const turn = y1 + bh + (isLow ? 0 : 1);
  const routes: Record<string, Point[]> = {
    "queue>implement": [
      [side, y0 + half],
      [x1 - 1, y0 + half],
    ],
    "implement>commit": [
      [x1 + mid, y0 + half],
      [x2 - 1, y0 + half],
    ],
    "commit>review": [
      [cx(x2, 0.5), y0 + bh],
      [cx(x2, 0.5), y1 - 1],
    ],
    "review>fix": [
      [cx(x2, 0.35), y1 + bh],
      [cx(x2, 0.35), y2 - 1],
    ],
    "fix>review": [
      [cx(x2, 0.65), y2 - 1],
      [cx(x2, 0.65), y1 + bh],
    ],
    "fix>checks": [
      [x2 - 1, y2 + half - 1],
      [x1 + mid, y2 + half - 1],
    ],
    "checks>fix": [
      [x1 + mid, y2 + half + 1],
      [x2 - 1, y2 + half + 1],
    ],
    "review>checks": [
      [x2 - 1, y1 + half],
      [x2 - 4, y1 + half],
      [x2 - 4, turn],
      [cx(x1, 0.8), turn],
      [cx(x1, 0.8), y2 - 1],
    ],
    "checks>record": [
      [cx(x1, 0.35), y2 - 1],
      [cx(x1, 0.35), y1 + bh],
    ],
    "record>implement": [
      [cx(x1, 0.35), y1 - 1],
      [cx(x1, 0.35), y0 + bh],
    ],
    "record>done": [
      [cx(x1, 0.8), y1 - 1],
      [cx(x1, 0.8), y1 - 2],
      [x3 - 1, y1 - 2],
    ],
  };
  const drawn = new Map(Object.entries(routes).map(([k, p]) => [k, c.path(p, EDGE)]));
  c.put(cx(x2, 0.35) - 9, y1 + bh + 1, "findings", MUTED);
  c.put(cx(x2, 0.65) + 2, y1 + bh + 1, "re-review", MUTED);
  c.put(x1 + mid + 2, y2 + half + 2, "fail", MUTED);
  c.put(cx(x1, 0.35) + 2, y0 + bh + 1, "next unit", MUTED);

  const flashing = new Set(
    s.isAnimated
      ? s.pulses
          .filter((p) => frame - p.at >= PULSE_FRAMES && frame - p.at < PULSE_FRAMES + 8)
          .map((p) => p.to)
      : [],
  );

  for (const stage of Object.keys(at) as Stage[]) {
    const [x, y] = at[stage];
    const here = view.tokens.filter((t) => t.stage === stage && t.state !== "move");
    const running = here.filter((t) => t.state === "run").length;
    const busy = running > 0;
    const color = here.length
      ? colorOf(here.find((t) => t.state === "run")?.lane ?? here[0]!.lane)
      : MUTED;
    c.box(
      x,
      y,
      mid,
      bh,
      running ? `${stage.toUpperCase()} · ${running} running` : stage.toUpperCase(),
      flashing.has(stage) ? HOT : color,
      busy || flashing.has(stage),
    );
    const inner = bh - 2;
    const each =
      here.length * 3 <= inner + 1 ? 3 : here.length * 2 <= inner || here.length === 1 ? 2 : 1;
    here.slice(0, Math.max(1, Math.floor(inner / each))).forEach((t, i) => {
      const row = y + 1 + i * each + (each > 1 && inner > here.length * each ? 1 : 0);
      const looping = t.round >= 3;
      const isWaiting = t.state === "wait";
      const tone = isWaiting
        ? MUTED
        : looping && s.isAnimated && Math.floor(frame / 4) % 2
          ? WARN
          : colorOf(t.lane);
      let tx = c.put(x + 3, row, `${mark(s, t)} ${t.lane}  ${t.unit}`, tone, !isWaiting);
      if (t.round > 1) tx = c.put(tx + 2, row, `↻${t.round}`, looping ? WARN : "#e0af68", true);
      const waits = t.wait ? `waits: ${t.wait}` : "waiting";
      c.put(tx + 2, row, isWaiting ? waits : (s.age.get(t.lane) ?? ""), MUTED);
      if (each > 1 && row + 1 <= y + bh - 2)
        c.put(x + 5, row + 1, (s.titles.get(t.unit) ?? "").slice(0, mid - 7), MUTED);
    });
  }

  // the lanes beside the loop
  c.box(0, y0, side, bh, "QUEUE", MUTED, false);
  view.queue
    .slice(0, bh - 2)
    .forEach((q, i) =>
      c.put(2, y0 + 1 + i, `· ${q.lane}  ${q.unit}`.slice(0, side - 4), colorOf(q.lane)),
    );
  const waitH = tall - bh - vg;
  c.box(0, y1, side, waitH, "WAITING", MUTED, false);
  const per = isLow ? 1 : 3;
  view.waiting.slice(0, Math.floor((waitH - 2) / per)).forEach((w, i) => {
    const row = y1 + 1 + i * per;
    if (isLow)
      c.put(
        2,
        row,
        `⏸ ${w.lane} ${w.unit} < ${w.on.join(" ")}`.slice(0, side - 4),
        colorOf(w.lane),
      );
    else {
      c.put(2, row, `⏸ ${w.lane}  ${w.unit}`.slice(0, side - 4), colorOf(w.lane));
      c.put(4, row + 1, `for ${w.on.join(" ")}`.slice(0, side - 6), MUTED);
    }
  });
  c.box(x3, y0, side, tall, `DONE ${view.done.length}`, view.done.length ? OK : MUTED, false);
  let dy = y0 + 1;
  for (const d of view.doneByLane) {
    if (dy >= y0 + tall - 1) break;
    c.put(x3 + 2, dy, d.lane.slice(0, 10), colorOf(d.lane), true);
    let dx = x3 + 2 + Math.min(11, d.lane.length + 2);
    for (const u of d.units) {
      if (dx + u.length > s.cols - 2) {
        dy++;
        dx = x3 + 4;
      }
      if (dy >= y0 + tall - 1) break;
      const isNew = s.isAnimated && frame - (s.fresh.get(u) ?? -FRESH_FRAMES) < FRESH_FRAMES;
      dx = c.put(dx, dy, u, isNew && Math.floor(frame / 3) % 2 ? HOT : OK, isNew) + 1;
    }
    dy++;
  }

  // the lanes between two stages go along the arrow, again and again
  const edges = new Map<string, Token[]>();
  for (const t of view.tokens.filter((x) => x.state === "move")) {
    const edge = `${t.from}>${t.stage}`;
    edges.set(edge, [...(edges.get(edge) ?? []), t]);
  }
  for (const [edge, lanes] of edges) {
    const cells = drawn.get(edge);
    if (!cells) continue;
    // a dot in the colour of the lane alone: the arrows are too short for names. The dots keep
    // their distance, so a loop longer than the arrow takes the lanes past one after another
    const loop = Math.max(cells.length, lanes.length * DOT_GAP);
    lanes.forEach((t, k) => {
      const step = s.isAnimated ? Math.floor(frame / 2) : Math.floor(cells.length / 2);
      const cell = cells[(step + k * DOT_GAP) % loop];
      if (cell) c.put(cell[0], cell[1], "●", colorOf(t.lane), true);
    });
  }

  // tokens travelling to their next state
  if (s.isAnimated)
    for (const p of s.pulses) {
      const cells = drawn.get(`${p.from}>${p.to}`);
      const t = (frame - p.at) / PULSE_FRAMES;
      if (!cells || t < 0 || t >= 1) continue;
      const i = Math.floor(t * cells.length);
      for (const [back, ch] of [
        [2, "·"],
        [1, "•"],
        [0, "●"],
      ] as const) {
        const cell = cells[i - back];
        if (cell) c.put(cell[0], cell[1], ch, colorOf(p.lane), true);
      }
    }

  // side tracks and the PR stage
  let sy = top + tall;
  const spin = s.isAnimated ? SPIN[frame % SPIN.length]! : "●";
  for (const kind of ["decide", "recover"] as const) {
    const items = view.sides.filter((x) => x.kind === kind);
    const name = kind === "decide" ? "DECIDE  " : "RECOVERY";
    let x = c.put(
      1,
      sy,
      name,
      items.length ? (kind === "recover" ? WARN : "#e0af68") : MUTED,
      items.length > 0,
    );
    if (!items.length) c.put(x + 2, sy, "none", MUTED);
    for (const item of items)
      x = c.put(x + 2, sy, `${spin} ${item.who} (${item.label})`, colorOf(item.who), true);
    sy++;
  }
  const active = view.prs.find((p) => p.state === "active");
  let x = c.put(1, sy, "PR STAGE  ", active ? HOT : MUTED, true);
  PR_STEPS.forEach((step, i) => {
    const on = active?.step === i;
    x = c.put(
      x,
      sy,
      on ? `[ ${spin} ${step.toUpperCase()} ]` : step.toUpperCase(),
      on ? "#e0af68" : active && i < active.step ? OK : MUTED,
      on,
    );
    if (i < PR_STEPS.length - 1) x = c.put(x, sy, " ──▶ ", EDGE);
  });
  if (active) c.put(x + 3, sy, active.id, "#e0af68", true);
  if (s.note) c.put(c.w - s.note.length - 1, sy, s.note, MUTED);

  return c.runs().slice(0, sy + 1);
}
