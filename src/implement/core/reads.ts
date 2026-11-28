// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DIR, GOAL, LEDGER, REPO, SC, TOOLS, abs, chapterOf } from "../config.ts";
import { plan } from "../plan.ts";
import { run } from "../run.ts";
import { GIT_SCHEMA } from "../schemas.ts";

/**
 * A unit names the chapter of its design, a PR the chapters of its units' designs, the whole review
 * every chapter
 */
export const chaptersOf = (key) => {
  const pr = plan.prs.find((p) => p.id === key);
  const us = plan.units.filter((u) => (pr ? pr.units.includes(u.id) : u.id === key));
  return [...new Set((us.length ? us : plan.units).map((u) => chapterOf.get(abs(u.design))))];
};
export const FEEDBACK_ENTRY = "<outDir>/FEEDBACK.md";
export const fbOf = (key) => {
  if (!key) throw new Error("no feedback copy is named for this agent");
  return `${DIR}/feedback/${key}.md`;
};
export const ROLE_FILE = { wholeReviewer: "whole-reviewer" };
/**
 * The fixer writes code under the implementer's rules and the whole reviewer reviews under the
 * reviewer's
 */
export const ROLE_BEFORE = { fixer: ["implementer"], wholeReviewer: ["reviewer"] };
/** The skip notice of a unit that continues after a unit it depends on was skipped, by unit */
export const notices = {};
export const readList = (role, fb) => [
  ...new Set([
    `${SC}/roles/common.md`,
    ...(ROLE_BEFORE[role] || []).map((r) => `${SC}/roles/${r}.md`),
    `${SC}/roles/${ROLE_FILE[role] || role}.md`,
    ...[...args.rules.common, ...args.rules.roles[role]]
      .filter((p) => p !== FEEDBACK_ENTRY)
      .map((p) => abs(p.replaceAll("<outDir>", args.outDir))),
    ...(["decider", "integrator", "recovery"].includes(role) ? [LEDGER] : []),
    GOAL,
    fbOf(fb),
    ...(role === "implementer" && notices[fb] ? [notices[fb]] : []),
  ]),
];
export const readingText = (list, key) => {
  const cs = chaptersOf(key).map((c) => JSON.stringify(c));
  return `Read these files whole first, in this order: ${list.join(", ")}. The decision record is ${LEDGER}. The chapter${cs.length > 1 ? "s" : ""} of the goal file for this work: ${cs.join(", ")}.`;
};
// ---------- the reading check (the form of the design round) ----------
export const READS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      file: { type: "string" },
      part: { type: "string", description: '"start-end" for a file read in part' },
      linesRead: { type: "number" },
      totalLines: { type: "number" },
      quote: {
        type: "string",
        description: "one line from the second half of the file (or of the part)",
      },
    },
    required: ["file", "linesRead", "totalLines", "quote"],
  },
};
export const withReads = (schema) => ({
  ...schema,
  properties: { ...schema.properties, reads: READS },
  required: [...schema.required, "reads"],
});
export const readsText = (list) =>
  `\nIn "reads", list every file you read, each with linesRead, totalLines and a quote of one line from the second half of the file (for a file read in part, give "part" as "start-end" and quote from the second half of that part). It holds at least the reading list of this prompt: ${list.join(", ")}. A script checks the counts and the quote against the files.`;
export const readFailures = [];
export const readCheck = async (label, list, reads, phase) => {
  const r = await run(
    "haiku",
    `Work in ${REPO}. Edit nothing. Run this command exactly as written and return its output (one JSON line), unchanged, as "note" with ok true:
node ${TOOLS}/check-reads.mjs ${REPO} <<'READS_JSON'
${JSON.stringify({ expected: list.map((file) => ({ file })), reads: reads || [] })}
READS_JSON`,
    { label: `readcheck ${label}`, phase, schema: GIT_SCHEMA },
  );
  // a check that could not run does not hold the work up
  if (!r) return { ok: true, reasons: [] };
  let v = null;
  try {
    v = JSON.parse(String(r.note).trim().split("\n").pop());
  } catch {}
  if (!v) return { ok: false, reasons: [`the checker gave no JSON: ${r.note}`] };
  return {
    ok: v.ok === true,
    reasons: (v.items || []).filter((x) => !x.ok).map((x) => `${x.file}: ${x.reason}`),
  };
};
