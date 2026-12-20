/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the round is doing, read from the units table and the workflow journal. */

export type Unit = { id: string; lane: string; needs: string[]; title: string };
export type Pr = { id: string; units: string[] };
export type Table = {
  version: string;
  units: Unit[];
  prs: Pr[];
  done: string[];
  donePrs: string[];
};

export type Stage = "implement" | "commit" | "review" | "fix" | "checks" | "record";
/**
 * Where a lane is. It runs in a stage while an agent of that stage works for it. It moves to a
 * stage while the next step is certain and not yet started. It waits in a stage for an answer, or
 * while the next step is open.
 */
export type Token = {
  lane: string;
  unit: string;
  stage: Stage;
  state: "run" | "move" | "wait";
  round: number;
  /** A moving lane: where it comes from. */
  from?: Stage | "queue";
  /** A waiting lane: what it waits for, when a call says so. */
  wait?: string;
};
export type Side = { who: string; kind: "decide" | "recover"; label: string };
export type PrState = { id: string; state: "done" | "active" | "todo"; step: number };

export type View = {
  version: string;
  total: number;
  done: string[];
  tokens: Token[];
  queue: { lane: string; unit: string }[];
  waiting: { lane: string; unit: string; on: string[] }[];
  doneByLane: { lane: string; units: string[] }[];
  sides: Side[];
  prs: PrState[];
};

export type Row = { type: string; key?: string; label?: string; agentId?: string };

export function parseTable(text: string): Table {
  const d = JSON.parse(text);
  const units: Unit[] = (d.units ?? []).map((u: any) => ({
    id: u.id,
    lane: u.branch ? `${u.lane}+${u.branch}` : u.lane,
    needs: u.needs ?? [],
    title: u.title ?? "",
  }));

  return {
    version: d.version ?? "?",
    units,
    prs: (d.prs ?? []).map((p: any) => ({ id: p.id, units: p.units ?? [] })),
    done: Object.keys(d.done ?? {}),
    donePrs: Object.keys(d.donePrs ?? {}),
  };
}

export function parseJournal(text: string): Row[] {
  return text.split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line) as Row] : [];
    } catch {
      // the last line may be half written
      return [];
    }
  });
}

const UNIT_STAGE: Record<string, Stage> = {
  impl: "implement",
  commit: "commit",
  batch: "commit",
  review: "review",
  audit: "review",
  fix: "fix",
  fixup: "fix",
  settle: "fix",
  checks: "checks",
  diagnose: "checks",
  tip: "record",
  record: "record",
  clean: "record",
};
/** The calls that make a lane ready for its implementer. */
const PREPARE = new Set(["history", "head", "worktree"]);
/** The stages whose end leaves one next stage only. */
const NEXT: Partial<Record<Stage, Stage>> = { implement: "commit", commit: "review" };
const SIDE: Record<string, Side["kind"]> = {
  decide: "decide",
  consult: "decide",
  advise: "decide",
  measure: "decide",
  recover: "recover",
};
/** The steps of a PR stage, in their order. */
export const PR_STEPS = ["integrate", "review", "fix", "checks", "point"];
const PR_STEP: Record<string, number> = {
  integrate: 0,
  review: 1,
  fix: 2,
  fixup: 2,
  settle: 2,
  checks: 3,
  diagnose: 3,
  point: 4,
};

export function derive(table: Table, rows: Row[]): View {
  const units = new Map(table.units.map((u) => [u.id, u]));
  const prIds = new Set(table.prs.map((p) => p.id));
  const open = new Map<string, string>();
  const done = new Set(table.done);
  type Last = {
    lane: string;
    unit: string;
    stage?: Stage;
    isEnded: boolean;
    round: number;
    at: number;
  };
  const latest = new Map<string, Last>();
  const prStep = new Map<string, number>();
  const prDone = new Set(table.donePrs);
  const labels = new Map<string, string>();
  const names = (label: string) =>
    label
      .split(" ")
      .slice(1)
      .map((w) => w.replace(/-c\d+.*$/, ""));

  rows.forEach((row, at) => {
    if (row.type === "started" && row.key && row.label) {
      labels.set(row.key, row.label);
      open.set(row.key, row.label);
    } else if (row.key) open.delete(row.key);
    const label = row.key ? labels.get(row.key) : undefined;
    if (!label) return;
    const words = label.split(" ");
    const verb = words[0]!;
    const id = names(label).find((w) => units.has(w) || prIds.has(w));
    if (!id) return;
    const recorded = verb === "record" || (verb === "batch" && words.includes("record"));
    if (row.type === "result" && units.has(id) && recorded) done.add(id);
    if (prIds.has(id)) {
      const pointed = verb === "point" && !words.includes("before");
      if (verb in PR_STEP && (verb !== "point" || pointed)) prStep.set(id, PR_STEP[verb]!);
      if (pointed && row.type === "result") prDone.add(id);
      return;
    }
    const stage = recorded ? "record" : UNIT_STAGE[verb];
    const before = latest.get(id);
    const lane = units.get(id)!.lane;
    if (stage && row.type === "started") {
      const round = verb === "review" ? Number(words.at(-1)) || 1 : (before?.round ?? 1);
      latest.set(id, { lane, unit: id, stage, isEnded: false, round, at });
    } else if (stage && row.type === "result" && before?.stage === stage) {
      before.isEnded = true;
      before.at = at;
    } else if (PREPARE.has(verb) && !before?.stage)
      latest.set(id, { lane, unit: id, isEnded: false, round: 1, at });
  });

  const running = [...open.values()];
  const activeUnits = new Set(
    running
      .filter((l) => UNIT_STAGE[l.split(" ")[0]!])
      .flatMap((l) => names(l).filter((w) => units.has(w))),
  );
  const sides: Side[] = running.flatMap((label) => {
    const kind = SIDE[label.split(" ")[0]!];
    if (!kind) return [];
    const id = names(label).find((w) => units.has(w) || prIds.has(w));

    return [{ who: id ? (units.get(id)?.lane ?? id) : "?", kind, label }];
  });

  const sideOf = (unit: string) =>
    running.find((l) => SIDE[l.split(" ")[0]!] && names(l).includes(unit))?.split(" ")[0];
  const tokenOf = ({ lane, unit, stage, isEnded, round }: Last): Token => {
    const own = { lane, unit, round };
    if (stage && activeUnits.has(unit)) return { ...own, stage, state: "run" };
    const wait = sideOf(unit);
    if (wait) return { ...own, stage: stage ?? "implement", state: "wait", wait };
    if (!stage) return { ...own, stage: "implement", state: "move", from: "queue" };
    const next = isEnded ? NEXT[stage] : undefined;

    return next
      ? { ...own, stage: next, state: "move", from: stage }
      : { ...own, stage, state: "wait" };
  };

  // one token per lane: its latest unit that is not finished
  const byLane = new Map<string, Last>();
  for (const t of latest.values()) {
    if (done.has(t.unit) && !activeUnits.has(t.unit)) continue;
    const other = byLane.get(t.lane);
    if (!other || other.at < t.at) byLane.set(t.lane, t);
  }

  const queue: View["queue"] = [];
  const waiting: View["waiting"] = [];
  const doneByLane: View["doneByLane"] = [];
  for (const lane of new Set(table.units.map((u) => u.lane))) {
    const own = table.units.filter((u) => u.lane === lane);
    const finished = own.filter((u) => done.has(u.id)).map((u) => u.id);
    if (finished.length) doneByLane.push({ lane, units: finished });
    if (byLane.has(lane)) continue;
    const next = own.find((u) => !done.has(u.id));
    if (!next) continue;
    const on = next.needs.filter((n) => !done.has(n));
    if (on.length) waiting.push({ lane, unit: next.id, on });
    else queue.push({ lane, unit: next.id });
  }

  const activePrs = new Set(running.flatMap((l) => names(l).filter((w) => prIds.has(w))));
  const prs: PrState[] = table.prs.map((p) => ({
    id: p.id,
    state:
      activePrs.has(p.id) || (prStep.has(p.id) && !prDone.has(p.id))
        ? "active"
        : prDone.has(p.id)
          ? "done"
          : "todo",
    step: prStep.get(p.id) ?? 0,
  }));

  return {
    version: table.version,
    total: table.units.length,
    done: table.units.filter((u) => done.has(u.id)).map((u) => u.id),
    tokens: Array.from(byLane.values(), tokenOf),
    queue,
    waiting,
    doneByLane,
    sides,
    prs,
  };
}
