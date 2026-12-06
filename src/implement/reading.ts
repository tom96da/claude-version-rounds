// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { feedbackOf, inRoot } from "#core";
import type { ReadEntry } from "#core";

import { FLOW, GOAL, LEDGER, REPO, chapterOf } from "./config.ts";
import { args } from "./input.ts";
import { plan } from "./plan.ts";

/**
 * The chapters of the goal file for a key. A unit names the chapter of its design, a PR the
 * chapters of its units' designs, the whole review every chapter.
 *
 * @param key - the unit, the PR or "whole"
 * @returns the chapters
 */
export function chaptersOf(key: string | undefined) {
  const pr = plan.prs.find((p) => p.id === key);
  const us = plan.units.filter((u) => (pr ? pr.units.includes(u.id) : u.id === key));
  return [
    ...new Set((us.length ? us : plan.units).map((u) => chapterOf.get(inRoot(REPO, u.design)))),
  ];
}
/** The entry of the common rules list that stands for the feedback copy of a unit or stage. */
export const FEEDBACK_ENTRY = "<outDir>/FEEDBACK.md";
/** The role file of a role whose name differs from the role. */
export const ROLE_FILE: Record<string, string> = { wholeReviewer: "whole-reviewer" };
/**
 * The fixer writes code under the implementer's rules and the whole reviewer reviews under the
 * reviewer's.
 */
export const ROLE_BEFORE: Record<string, string[]> = {
  fixer: ["implementer"],
  wholeReviewer: ["reviewer"],
};
/** The skip notice of a unit that continues after a unit it depends on was skipped, by unit. */
export const notices: Record<string, string> = {};
/**
 * The reading list of a role: the role files, the project rules, the record, the goal and the
 * feedback copy of the unit or stage.
 *
 * @param role - the role
 * @param fb - the key of the feedback copy
 * @returns the reading list
 */
export function readList(role: string, fb: string | undefined): ReadEntry[] {
  return [
    ...new Set([
      `${FLOW}/roles/common.md`,
      ...(ROLE_BEFORE[role] || []).map((r) => `${FLOW}/roles/${r}.md`),
      `${FLOW}/roles/${ROLE_FILE[role] || role}.md`,
      ...[...args.rules.common, ...args.rules.roles[role]]
        .filter((p) => p !== FEEDBACK_ENTRY)
        .map((p) => inRoot(REPO, p.replaceAll("<outDir>", args.outDir))),
      // the decision agent searches the record in place of reading all of it
      ...(["integrator", "recovery"].includes(role) ? [LEDGER] : []),
      GOAL,
      feedbackOf(fb),
      ...(role === "implementer" && fb !== undefined && notices[fb] ? [notices[fb]] : []),
    ]),
  ].map((file) => ({ file }));
}
/**
 * The reading instruction of a prompt, with the decision record and the chapters of the goal file.
 */
export function readingText(list: ReadEntry[], key: string | undefined) {
  const cs = chaptersOf(key).map((c) => JSON.stringify(c));
  return `Read these files whole first, in this order: ${list.map((f) => f.file).join(", ")}. The decision record is ${LEDGER}. The chapter${cs.length > 1 ? "s" : ""} of the goal file for this work: ${cs.join(", ")}.`;
}
