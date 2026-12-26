/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What a design round does, read from its journal: where each design is, and the stages of them all. */

import type { Row } from "./journal";
import type { Side } from "./types";

export type DesignSpec = { letter: string; file: string; model?: string };
export type DesignTable = { version: string; designs: DesignSpec[] };

/** The stages of the round, in their order; a design is in the first four. */
export const DESIGN_STAGES = [
  "write",
  "measure",
  "reconcile",
  "review",
  "fix",
  "units",
  "whole",
] as const;
export type DesignStage = "write" | "measure" | "review" | "fix";
export type StepState = "todo" | "run" | "done";

export type DesignToken = {
  letter: string;
  file: string;
  stage: DesignStage;
  state: "run" | "wait";
  /** What its latest call says: the model of a writer, the pass of a measurement, the round of a review. */
  detail: string;
  /** The passes of the measurement and the rounds of the review so far. */
  passes: number;
  round: number;
  written: boolean;
};

export type DesignView = {
  version: string;
  designs: DesignToken[];
  /** The stages that stand for all the designs. */
  steps: { reconcile: StepState; units: StepState; whole: StepState };
  /** The place in DESIGN_STAGES of the latest stage that has started. */
  now: number;
  sides: Side[];
};

/** Whether a text is the units table or input object of a design round. */
export function isDesignTable(text: string) {
  try {
    const d = JSON.parse(text) as { designs?: { letter?: string }[] };

    return Array.isArray(d.designs) && d.designs.some((x) => typeof x.letter === "string");
  } catch {
    return false;
  }
}

/** Reads the designs of the input object of a design round. */
export function parseDesignTable(text: string): DesignTable {
  const d = JSON.parse(text) as { version?: string; designs?: Partial<DesignSpec>[] };

  return {
    version: d.version ?? "?",
    designs: (d.designs ?? []).map((x) => ({
      letter: String(x.letter),
      file: x.file ?? "",
      model: x.model,
    })),
  };
}

const PHASE_STAGE: Record<string, DesignStage> = {
  Write: "write",
  Measure: "measure",
  Review: "review",
  Fix: "fix",
};
const PHASE_ORDER: Record<string, number> = {
  Write: 0,
  Measure: 1,
  Reconcile: 2,
  Review: 3,
  Fix: 4,
  Units: 5,
  "Whole review": 6,
};

type Seen = { phase: string; label: string; isOpen: boolean };

/** The step of a stage that stands for all the designs, from its calls. */
function stepOf(calls: Seen[], isLater: boolean): StepState {
  if (!calls.length) return "todo";
  if (calls.some((c) => c.isOpen)) return "run";

  return isLater || calls.length ? "done" : "todo";
}

export function deriveDesign(table: DesignTable, rows: Row[]): DesignView {
  const letters = new Set(table.designs.map((d) => d.letter));
  const open = new Map<string, Seen>();
  const calls: Seen[] = [];
  const written = new Set<string>();
  const latest = new Map<string, Seen>();
  const passes = new Map<string, number>();
  const rounds = new Map<string, number>();
  const seen = new Map<string, Seen>();
  let now = 0;
  for (const row of rows) {
    if (row.type === "started" && row.key && row.label) {
      const call = { phase: row.phase ?? "", label: row.label, isOpen: true };
      seen.set(row.key, call);
      open.set(row.key, call);
      calls.push(call);
      now = Math.max(now, PHASE_ORDER[call.phase] ?? 0);
      const words = call.label.split(" ");
      const letter = words.slice(1).find((w) => letters.has(w));
      if (letter && call.phase in PHASE_STAGE) {
        latest.set(letter, call);
        if (
          call.phase === "Measure" &&
          !/ (decide|classify)\b/.test(call.label) &&
          words[0] === "measure"
        )
          passes.set(letter, (passes.get(letter) ?? 0) + 1);
        const round = /^r(\d+)$/.exec(words[2] ?? "")?.[1];
        if (round) rounds.set(letter, Math.max(rounds.get(letter) ?? 0, Number(round)));
      }
    } else if (row.key) {
      const call = seen.get(row.key);
      if (call) {
        call.isOpen = false;
        const words = call.label.split(" ");
        if (call.phase === "Write" && words[0] === "write" && letters.has(words[1] ?? ""))
          written.add(words[1]!);
      }
      open.delete(row.key);
    }
  }
  const inPhase = (name: string) => calls.filter((c) => c.phase === name);
  const detailOf = (call: Seen | undefined, passesOf: number, model?: string) => {
    if (!call) return "";
    const words = call.label.split(" ");
    if (call.phase === "Review") return words.slice(2).join(" ");
    if (call.phase === "Fix") return `fix ${words[2] ?? ""}`.trim();
    if (call.phase === "Measure") return `pass ${passesOf}`;

    return model ?? words[2] ?? "";
  };

  return {
    version: table.version,
    designs: table.designs.map((d) => {
      const call = latest.get(d.letter);
      const stage = PHASE_STAGE[call?.phase ?? "Write"]!;

      return {
        letter: d.letter,
        file: d.file,
        stage,
        state: call?.isOpen ? "run" : "wait",
        detail: detailOf(call, passes.get(d.letter) ?? 0, d.model),
        passes: passes.get(d.letter) ?? 0,
        round: rounds.get(d.letter) ?? 0,
        written: written.has(d.letter),
      };
    }),
    steps: {
      reconcile: stepOf(inPhase("Reconcile"), now > 2),
      units: stepOf(inPhase("Units"), now > 5),
      whole: stepOf(inPhase("Whole review"), false),
    },
    now,
    sides: [...open.values()].flatMap((c): Side[] => {
      if (c.phase !== "Advise" && c.phase !== "Decide") return [];
      const letter = c.label
        .split(" ")
        .slice(1)
        .find((w) => letters.has(w));

      return [{ who: letter ?? "?", kind: "decide", label: c.label }];
    }),
  };
}
