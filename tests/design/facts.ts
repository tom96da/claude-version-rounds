// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Finding ids follow the script: <letter>r<N>-<n> for a review of one design, whole<letter>r<N>-<n>
// for its Fable round and whole<letters>r5-<n> for "whole review fable", production first.

import type { Call, Finding } from "../support/runtime.ts";
import { letterOf } from "./support.ts";
import type { DesignRun } from "./support.ts";

export const SCHEDULE = [
  "sonnet",
  "sonnet",
  "opus",
  "sonnet",
  "fable",
  "sonnet",
  "sonnet",
  "sonnet",
];

/** A review of the run: the designs it covers, its round, its model and its findings with ids. */
export interface Review {
  c: Call;
  letters: string[];
  round: number;
  model: string;
  findings: Array<Finding & { id: string; design: string }>;
}

export const norm = (t: unknown) => String(t).trim().replace(/\s+/g, " ").toLowerCase();
export const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const isHeavy = (f: Finding) => f.kind !== "suggestion" && f.score >= 6;
/** The reading list of a check, from the input of a runner or the self check of a prompt. */
export const readsExpected = (prompt: string): Array<{ file: string }> =>
  JSON.parse(/\{"expected": ?(\[.*?\]), ?"reads"/s.exec(prompt)?.[1] ?? "[]");

/** The facts of a run that most checks read. */
export function facts(run: DesignRun) {
  const { calls, args } = run;
  const at = (p: string) => (p.startsWith("/") ? p : `${args.root}/${p}`);
  const letter = (l: string) => letterOf(l, run.U);
  const pre = args.skipWrite ? args.designs.map((d) => d.letter) : [];
  const written = (i: number) => [
    ...pre,
    ...calls
      .filter((c) => c.i < i && c.reply && c.label.startsWith("write "))
      .map((c) => letter(c.label) ?? ""),
  ];
  const allWritten = [...new Set(written(Infinity))];
  const reviews: Review[] = [];
  for (const c of calls) {
    const m = /^review (\S+) r(\d+) (\S+)$/.exec(c.label);
    if (!m && c.label !== "whole review fable") continue;
    const letters = m ? [m[1] ?? ""] : written(c.i);
    const prefix = m
      ? `${m[3] === "fable" ? "whole" : ""}${m[1]}r${m[2]}`
      : `whole${letters.join("")}r5`;
    const findings = [...(c.reply?.production ?? []), ...(c.reply?.other ?? [])].map((f, k) => ({
      ...f,
      id: `${prefix}-${k + 1}`,
      design: f.design ?? (m ? (m[1] ?? "") : "plan"),
    }));
    reviews.push({ c, letters, round: m ? +(m[2] ?? 0) : 5, model: m?.[3] ?? "fable", findings });
  }
  return { calls, args, at, letter, written, allWritten, reviews };
}

/**
 * The reviews and fixes of each design in call order, from the history in the script's result.
 * The whole review counts for every design written before it.
 */
export function events(run: DesignRun) {
  const { calls, out } = run;
  const { letter, written } = facts(run);
  type Ev = {
    kind: "review" | "fix";
    round?: number | "whole";
    model?: string;
    c: Call;
    heavy: Finding[];
    cross: Finding[];
    rejected: number;
  };
  const ev: Record<string, Ev[]> = {};
  const push = (x: string, e: Ev) => (ev[x] ??= []).push(e);
  const base = (l: string) => l.replace(/( retry| reread)+$/, "");
  for (const d of out?.designs ?? [])
    for (const h of d.history) {
      const own = `review ${d.letter} r${h.round} ${h.model}`;
      const whole = h.model === "fable" && h.round === 5;
      const c = calls.findLast(
        (k) =>
          !!k.reply &&
          (base(k.label) === own ||
            (whole && base(k.label) === "whole review fable" && written(k.i).includes(d.letter))),
      );
      if (!c) continue;
      const p = c.reply?.production ?? [];
      if (base(c.label) === "whole review fable")
        push(d.letter, {
          kind: "review",
          round: "whole",
          model: "fable",
          c,
          heavy: p.filter((f) => f.design === d.letter && f.score >= 6),
          cross: [],
          rejected: 0,
        });
      else
        push(d.letter, {
          kind: "review",
          round: h.round,
          model: h.model,
          c,
          heavy: p.filter((f) => f.score >= 6 && (f.design ?? d.letter) === d.letter),
          cross: p.filter((f) => f.design && f.design !== d.letter),
          rejected: 0,
        });
    }
  for (const c of calls) {
    const x = letter(c.label);
    if (c.label.startsWith("fix ") && x) {
      const rejected = c.reply?.["rejected"];
      push(x, {
        kind: "fix",
        c,
        heavy: [],
        cross: [],
        rejected: Array.isArray(rejected) ? rejected.length : 0,
      });
    }
  }
  for (const x of Object.keys(ev)) ev[x]?.sort((a, b) => a.c.i - b.c.i);
  const reviewsOf = (x: string) => (ev[x] ?? []).filter((e) => e.kind === "review");
  const tag = (e: Ev) =>
    `${e.round === "whole" ? "whole" : `r${e.round}`}:${e.model}${e.c.reply ? (e.heavy.length ? `(heavy ${e.heavy.length})` : "") : "(null)"}`;
  return { ev, reviewsOf, tag };
}
