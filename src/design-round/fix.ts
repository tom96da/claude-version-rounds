// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DIR, FIXER_RULES, FLOW, GOAL } from "./config.ts";
import { call } from "./core/call.ts";
import { classifyPrompt, fixPrompt } from "./prompts.ts";
import { FIX_SCHEMA } from "./schemas.ts";
import { absorb, fail, live, roundOf } from "./state.ts";

/**
 * One fixer call whose reply must classify every id. resolutions come from `resolutions` alone; ids
 * the reply leaves out go back to the same fixer once ("<label> classify"), and one still missing
 * stays unclassified.
 */
export async function fixCall(st, label, prompt, items, reports) {
  const reads = [
    `${FLOW}/roles/common.md`,
    `${FLOW}/roles/fixer.md`,
    ...FIXER_RULES,
    GOAL,
    `${DIR}/${st.file}`,
    ...reports,
  ].map((file) => ({ file }));
  const opts = { phase: "Fix", schema: FIX_SCHEMA, letter: st.letter, reads, asks: true };
  const out = await call(st.model, prompt, { ...opts, label });
  if (!out) fail(st, label);
  absorb(st, out);
  const resolved = new Map();
  const take = (o) => {
    for (const r of (o && o.resolutions) || [])
      if (
        (r.resolution === "fixed" || r.resolution === "rejected") &&
        r.evidence &&
        !resolved.has(r.id)
      )
        resolved.set(r.id, r);
  };
  take(out);
  const missing = items.filter((f) => !resolved.has(f.id));
  if (missing.length) {
    const again = await call(st.model, classifyPrompt(st.d, reports, missing), {
      ...opts,
      label: `${label} classify`,
      retry: false,
    });
    absorb(st, again);
    take(again);
  }
  return resolved;
}
/**
 * A finding goes to the fixer of the design it names. All findings of a tick for one design go to
 * one fixer call, so two agents never edit one design at once.
 */
export const unrouted = [];
export async function fixAll(results, tick) {
  const byLetter = new Map();
  const entry = (st) => {
    if (!byLetter.has(st.letter)) byLetter.set(st.letter, { st, reports: new Set(), findings: [] });
    return byLetter.get(st.letter);
  };
  for (const res of results) {
    for (const f of res.findings) {
      const st = live().find((s) => s.letter === f.design);
      if (!st) {
        unrouted.push({ report: res.report, ...f });
        continue;
      }
      const e = entry(st);
      e.findings.push(f);
      e.reports.add(res.report);
    }
    // an unmeasured claim of a design's own review becomes a request of that design
    if (res.own) entry(res.own).reports.add(res.report);
  }
  await parallel(
    [...byLetter.values()].map(({ st, reports, findings }) => async () => {
      const label = `fix ${st.letter} r${roundOf(st, tick)}`;
      const resolved = await fixCall(st, label, fixPrompt(st.d, [...reports], findings), findings, [
        ...reports,
      ]);
      for (const f of findings) {
        const res = resolved.get(f.id);
        if (!res)
          st.unclassified.push({
            round: roundOf(st, tick),
            id: f.id,
            content: f.content,
            score: f.score,
          });
        else if (res.resolution === "rejected")
          st.rejected.push({ finding: f.content, evidence: res.evidence });
        st.previous.push({
          ...f,
          resolution: res ? res.resolution : "unclassified",
          resolutionEvidence: res ? res.evidence : undefined,
        });
      }
    }),
  );
}
