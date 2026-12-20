/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** A made-up journal that runs a units table, for trying the view without a round. */

import type { Row } from "./journal";
import type { Table } from "./types";

export function demoJournal(table: Table, steps: number): Row[] {
  const rows: Row[] = [];
  const done = new Set<string>();
  const lanes = new Map<string, { unit: string; plan: string[]; left: number; key: string }>();
  const prs = new Map<string, { plan: string[]; key: string; left: number }>();
  const built = new Set<string>();
  let n = 0;
  const start = (label: string) => {
    const key = `k${n++}`;
    rows.push({ type: "started", key, label });

    return key;
  };
  const planOf = (id: string, i: number) => [
    `history ${id}`,
    `impl ${id}`,
    `commit ${id}`,
    `review ${id} sonnet 1`,
    ...(i % 3 === 0 ? [`fix ${id} sonnet1 0`, `review ${id} sonnet 2`] : []),
    ...(i % 7 === 0 ? [`fix ${id} sonnet2 0`, `review ${id} sonnet 3`] : []),
    `checks ${id}-c1`,
    `record ${id}`,
  ];

  for (let step = 0; step < steps; step++) {
    for (const [i, u] of table.units.entries()) {
      if (done.has(u.id) || lanes.has(u.lane) || !u.needs.every((x) => done.has(x))) continue;
      if (table.units.find((v) => v.lane === u.lane && !done.has(v.id))?.id !== u.id) continue;
      const plan = planOf(u.id, i);
      lanes.set(u.lane, { unit: u.id, plan, left: 2 + ((i * 5) % 7), key: start(plan[0]!) });
      if (i % 5 === 2) rows.push({ type: "started", key: `d${u.id}`, label: `decide ${u.id} 0` });
    }
    for (const [lane, job] of lanes) {
      if (--job.left > 0) continue;
      // a few steps pass between two calls of a lane, in which it moves to its next stage
      if (job.key === "") {
        job.key = start(job.plan[0]!);
        job.left = 2 + ((step + job.unit.length) % 6);
        continue;
      }
      rows.push({ type: "result", key: job.key });
      rows.push({ type: "result", key: `d${job.unit}` });
      job.plan.shift();
      if (!job.plan.length) {
        done.add(job.unit);
        lanes.delete(lane);
        continue;
      }
      job.key = "";
      job.left = 3;
    }
    for (const p of table.prs) {
      if (built.has(p.id) || !p.units.every((u) => done.has(u))) continue;
      let job = prs.get(p.id);
      if (!job) {
        if (prs.size) continue;
        const plan = [
          `integrate ${p.id}`,
          `review ${p.id} opus 1`,
          `fix ${p.id} opus1 0`,
          `checks ${p.id}-c1`,
          `point ${p.id} after`,
        ];
        job = { plan, key: start(plan[0]!), left: 4 };
        prs.set(p.id, job);
        continue;
      }
      if (--job.left > 0) continue;
      rows.push({ type: "result", key: job.key });
      job.plan.shift();
      if (!job.plan.length) {
        built.add(p.id);
        prs.delete(p.id);
        continue;
      }
      job.key = start(job.plan[0]!);
      job.left = 4;
    }
  }

  return rows;
}
