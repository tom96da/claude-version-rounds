// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { ReadCheckForm } from "../core/reads.ts";
import { DIR, GOAL, LEDGER, SC, abs, chapterOf } from "./config.ts";
import { args } from "./input.ts";
import { plan } from "./plan.ts";
import { GIT_SCHEMA } from "./schemas.ts";

/**
 * A unit names the chapter of its design, a PR the chapters of its units' designs, the whole review
 * every chapter
 */
export const chaptersOf = (key: string | undefined) => {
  const pr = plan.prs.find((p) => p.id === key);
  const us = plan.units.filter((u) => (pr ? pr.units.includes(u.id) : u.id === key));
  return [...new Set((us.length ? us : plan.units).map((u) => chapterOf.get(abs(u.design))))];
};
export const FEEDBACK_ENTRY = "<outDir>/FEEDBACK.md";
export const fbOf = (key: string | undefined) => {
  if (!key) throw new Error("no feedback copy is named for this agent");
  return `${DIR}/feedback/${key}.md`;
};
export const ROLE_FILE: Record<string, string> = { wholeReviewer: "whole-reviewer" };
/**
 * The fixer writes code under the implementer's rules and the whole reviewer reviews under the
 * reviewer's
 */
export const ROLE_BEFORE: Record<string, string[]> = {
  fixer: ["implementer"],
  wholeReviewer: ["reviewer"],
};
/** The skip notice of a unit that continues after a unit it depends on was skipped, by unit */
export const notices: Record<string, string> = {};
export const readList = (role: string, fb: string | undefined) => [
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
    ...(role === "implementer" && fb !== undefined && notices[fb] ? [notices[fb]] : []),
  ]),
];
export const readingText = (list: string[], key: string | undefined) => {
  const cs = chaptersOf(key).map((c) => JSON.stringify(c));
  return `Read these files whole first, in this order: ${list.join(", ")}. The decision record is ${LEDGER}. The chapter${cs.length > 1 ? "s" : ""} of the goal file for this work: ${cs.join(", ")}.`;
};
export const readFailures: { label: string; reasons: string[] }[] = [];
/** The labels of the calls whose reading check gave no answer; their replies were used unchecked. */
export const readUnchecked: string[] = [];
/** The reply of the runner of a reading check. */
export const READ_CHECK: ReadCheckForm = {
  field: "note",
  schema: GIT_SCHEMA,
  ask: 'as "note" with ok true',
  closing: "",
};
