/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** The PRs one under another, each with how far it is on its way to a branch that is ready. */

import { PR_STEPS } from "../round/labels";
import type { Pr, PrState, Unit } from "../round/types";
import { Canvas } from "./canvas";
import { footer } from "./footer";
import { header } from "./header";
import type { Run, Scene } from "./scene";
import { BUSY, EDGE, HOT, mark, MUTED, OK, SPIN, WARN } from "./theme";
import type { ColorOf } from "./theme";

/** The stages of a PR as the screen names them: its units are built, then the steps of its stage. */
const STAGES = ["units", ...PR_STEPS.slice(0, -1), "ready"];
/** The first row below the header, and the rows of a PR in a box. */
const [TOP, BOX] = [3, 5];
/** The lines below the PRs: the side tracks and the PR stage. */
const BELOW = 3;

/** What a PR is at, read from the view. */
type Progress = {
  pr: Pr;
  units: Unit[];
  state: PrState["state"];
  done: number;
  /** The place in STAGES that the PR is at; past the last when it is ready. */
  at: number;
  /** Why nothing works on it, empty while something does or when it is ready. */
  waits: string;
};

/** What a PR that nothing works on waits for: a unit of another PR, or the PR before it. */
function waitsFor(s: Scene, pr: Pr, units: Unit[], before: Progress | undefined) {
  const done = new Set(s.view.done);
  const own = new Set(pr.units);
  const open = units.every((u) => done.has(u.id))
    ? undefined
    : units.flatMap((u) => u.needs).find((n) => !own.has(n) && !done.has(n));
  if (open) return `waits for ${open} (${s.table!.prs.find((p) => p.units.includes(open))?.id})`;

  return before && before.state !== "done" ? `waits for ${before.pr.id}` : "";
}

function progressOf(s: Scene): Progress[] {
  const out: Progress[] = [];
  for (const pr of s.table!.prs) {
    const units = s.table!.units.filter((u) => pr.units.includes(u.id));
    const known = s.view.prs.find((p) => p.id === pr.id);
    const state = known?.state ?? "todo";
    const done = units.filter((u) => s.view.done.includes(u.id)).length;
    const at = state === "done" ? STAGES.length : state === "active" ? 1 + known!.step : 0;
    const isWorked = state !== "todo" || s.view.tokens.some((t) => pr.units.includes(t.unit));
    const waits = isWorked ? "" : waitsFor(s, pr, units, out.at(-1));
    out.push({ pr, units, state, done, at, waits });
  }

  return out;
}

const signOf = (p: Progress) => (p.state === "done" ? "✔" : p.state === "active" ? "◐" : "·");
const colorOfPr = (p: Progress) =>
  p.state === "done" ? OK : p.state === "active" ? BUSY : p.done ? HOT : MUTED;

/** The bar of the finished units of a PR, with their count; returns the column after it. */
function bar(c: Canvas, p: Progress, x: number, y: number, width: number) {
  const filled = Math.round((p.done / Math.max(1, p.units.length)) * width);
  let at = c.put(x, y, "█".repeat(filled), OK);
  at = c.put(at, y, "░".repeat(width - filled), MUTED);

  return c.put(at, y, `  ${p.done}/${p.units.length} units`, HOT);
}

/**
 * The stages from left to right, with the one the PR is at. Each is named, or in a table only the
 * one the PR is at, under the names of the columns.
 */
function pipeline(
  c: Canvas,
  s: Scene,
  p: Progress,
  y: number,
  x: number,
  step: number,
  isNamed: boolean,
) {
  STAGES.forEach((name, i) => {
    const left = x + i * step;
    const isPast = i < p.at;
    const isHere = i === p.at && (p.state === "active" || (i === 0 && !p.waits));
    const spin = s.isAnimated ? SPIN[s.frame % SPIN.length]! : "●";
    const label = isNamed ? ` ${name}` : "";
    const sign = isPast ? "✔" : "·";
    const text = isHere ? `${spin} ${name.toUpperCase()}` : `${sign}${label}`;
    const color = isPast ? OK : isHere ? BUSY : MUTED;
    const end = c.put(left, y, text, color, isHere);
    if (i < STAGES.length - 1)
      c.put(end + 1, y, (isPast ? "━" : "┄").repeat(Math.max(0, left + step - end - 2)), color);
  });
}

/** The units of a PR with their marks, a running one with its stage. */
function units(c: Canvas, s: Scene, p: Progress, y: number, x: number, colorOf: ColorOf) {
  let at = x;
  for (const u of p.units) {
    const token = s.view.tokens.find((t) => t.unit === u.id);
    const isDone = s.view.done.includes(u.id);
    const sign = isDone ? "✔" : token ? mark(s, token) : "·";
    const stage = token?.state === "run" ? ` ${token.stage}` : "";
    const color = isDone ? OK : token ? colorOf(token.lane) : MUTED;
    at = c.put(at, y, `${sign}${u.id}${stage}`, color, stage !== "") + 2;
  }
  if (p.waits) c.put(at + 2, y, p.waits, WARN);
}

/** A PR in a box of its own. */
function box(c: Canvas, s: Scene, p: Progress, y: number, colorOf: ColorOf) {
  const name = `${p.pr.id} ${signOf(p)}${p.pr.branch ? `  ${p.pr.branch}` : ""}`;
  c.box(0, y, c.w, BOX, "", colorOfPr(p), p.state === "active");
  c.put(3, y, ` ${name} `, p.state === "todo" ? EDGE : colorOfPr(p), true);
  bar(c, p, 4, y + 1, Math.max(10, Math.min(60, Math.floor(c.w / 3))));
  pipeline(c, s, p, y + 2, 4, stepFor(c.w - 8), true);
  units(c, s, p, y + 3, 4, colorOf);
}

/** The cells that the last stage takes: its mark and name when the PR is there, and a cell clear of the frame. */
const LAST = 8;
/** The fewest cells that a stage takes before the next, so that the names stand clear. */
const LEAST = 11;
/** The cells that the count of the units takes after the bar. */
const COUNT = 8;

/** The cells from one stage to the next: the stages share the width, but the last. */
const stepFor = (width: number) => Math.floor((width - LAST) / (STAGES.length - 1));

/** The columns of the table: where the branch, the bar and the stages start. */
type Columns = { branch: number; bar: number; barWidth: number; stages: number; step: number };

/**
 * The stages take the least they need, the branch what its name needs up to a part of the width,
 * and the bar all that is left.
 */
function columnsOf(s: Scene, width: number): Columns {
  const longest = Math.max(6, ...s.table!.prs.map((p) => p.branch?.length ?? 0));
  const branch = 10;
  const bar = branch + Math.min(longest, 32, Math.floor(width * 0.18)) + 3;
  const stages = width - 2 - (STAGES.length - 1) * LEAST - LAST;
  const barWidth = Math.max(10, Math.min(100, stages - bar - COUNT));

  return { branch, bar, barWidth, stages: bar + barWidth + COUNT, step: 0 };
}

/** A PR on a row of the table: its branch, its units and its stages under their names. */
function row(c: Canvas, s: Scene, p: Progress, at: Columns, y: number) {
  c.put(2, y, `${p.pr.id} ${signOf(p)}`, colorOfPr(p), true);
  c.put(at.branch, y, (p.pr.branch ?? "").slice(0, at.bar - at.branch - 3), EDGE);
  const filled = Math.round((p.done / Math.max(1, p.units.length)) * at.barWidth);
  const x = c.put(at.bar, y, "█".repeat(filled), OK);
  c.put(x, y, "░".repeat(at.barWidth - filled), MUTED);
  c.put(at.bar + at.barWidth + 1, y, `${p.done}/${p.units.length}`, HOT);
  pipeline(c, s, p, y, at.stages, at.step, false);
}

/** The PRs as one table, for a view that has no room for their boxes. */
function table(c: Canvas, s: Scene, all: Progress[], per: number, colorOf: ColorOf) {
  const at = columnsOf(s, c.w);
  at.step = stepFor(c.w - 2 - at.stages);
  c.box(0, TOP, c.w, all.length * per + 3, "PULL REQUESTS", MUTED, false);
  c.put(at.branch, TOP + 1, "branch", MUTED);
  c.put(at.bar, TOP + 1, "done", MUTED);
  STAGES.forEach((name, i) => c.put(at.stages + i * at.step, TOP + 1, name, MUTED));
  all.forEach((p, i) => {
    const y = TOP + 2 + i * per;
    row(c, s, p, at, y);
    if (per > 1) units(c, s, p, y + 1, at.branch, colorOf);
    else if (p.waits) c.put(at.stages + at.step, y, ` ${p.waits} `, WARN);
  });
}

export function prScreen(s: Scene, colorOf: ColorOf): Run[][] {
  const all = progressOf(s);
  const isBoxed = TOP + all.length * BOX + BELOW <= s.rows;
  // the lines of each PR in the table: with its units, and a blank one, as the height allows
  const room = Math.floor((s.rows - TOP - 3 - BELOW) / Math.max(1, all.length));
  const per = Math.max(1, Math.min(3, room));
  const bottom = TOP + (isBoxed ? all.length * BOX : all.length * per + 3);
  const c = new Canvas(s.cols, bottom + BELOW + 1);
  header(c, s);
  if (isBoxed) all.forEach((p, i) => box(c, s, p, TOP + i * BOX, colorOf));
  else table(c, s, all, per, colorOf);
  const last = footer(c, s, bottom, colorOf);

  return c.runs().slice(0, last + 1);
}
