// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect } from "bun:test";

import type { Call, Finding, Reply, Rule } from "../support/runtime.ts";
import type { ImplementRun } from "./support.ts";

/** The dependents of C-3 in the fixture table, in the order of the ticket. */
export const C3DEPS = ["C-4", "M-0", "B-1", "B-2", "B-3", "B-4", "A-2", "A-3", "A-4"];

/**
 * The reply of an implementer that built its unit, with the fields that differ.
 *
 * @param extra - the fields that differ
 * @returns the reply
 */
export const built = (extra: Reply = {}): Reply => ({
  report: "",
  message: "feat: the unit",
  changedPaths: ["a"],
  outsideFiles: [],
  questions: [],
  commands: [],
  ...extra,
});

/**
 * The reply of an implementer that asks one question before it builds.
 *
 * @param question - the question
 * @param path - a path it changed, none when it changed nothing yet
 * @returns the reply
 */
export const asking = (question: string, path?: string): Reply =>
  built({ changedPaths: path ? [path] : [], questions: [{ question, context: "c" }] });

/**
 * The reply of a reviewer with its production findings.
 *
 * @param production - the findings
 * @returns the reply
 */
export const reviewed = (...production: Finding[]): Reply => ({
  report: "",
  production,
  other: [],
  previous: [],
  unmeasured: [],
});

/**
 * Rules under which the calls of a label give no answer, with the retry of each.
 *
 * @param label - the label
 * @param times - how many calls of the label and of its retry fail, every call when absent
 * @returns the rules
 */
export const dead = (label: string, times?: number): Rule[] => [
  { on: new RegExp(`^${label}$`), ...(times ? { nth: range(times) } : {}), reply: null },
  { on: new RegExp(`^${label} retry$`), ...(times ? { nth: range(times) } : {}), reply: null },
];
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/**
 * A rule that answers each label it matches the first time only.
 *
 * @param on - the labels
 * @param reply - the answer
 * @returns the rule
 */
export function firstOfEach(on: RegExp, reply: Rule["reply"]): Rule {
  const seen = new Set<string>();
  return { on, when: (c) => !seen.has(c.label) && !!seen.add(c.label), reply };
}

/** The labels of a run in start order. */
export const labels = (run: ImplementRun): string[] => run.calls.map((c) => c.label);

/**
 * The place of the n-th call of a label in start order.
 *
 * @param run - the run
 * @param label - the label
 * @param n - the occurrence, from 0
 * @returns the place, or -1
 */
export const nth = (run: ImplementRun, label: string, n: number): number =>
  labels(run).reduce<number[]>((a, x, i) => (x === label ? [...a, i] : a), [])[n] ?? -1;

/**
 * The first call of a label.
 *
 * @param run - the run
 * @param label - the label
 * @returns the call
 */
export const callOf = (run: ImplementRun, label: string): Call | undefined =>
  run.calls.find((c) => c.label === label);

/**
 * The prompt of the first call of a label, or "" when there is none.
 *
 * @param run - the run
 * @param label - the label
 * @returns the prompt
 */
export const promptOf = (run: ImplementRun, label: string): string =>
  callOf(run, label)?.prompt ?? "";

/**
 * The way of the first skip that named a unit, with the one who chose it.
 *
 * @param run - the run
 * @param unit - the unit
 * @returns the way, as "way" or "way:by"
 */
export const way = (run: ImplementRun, unit: string): string =>
  (run.out?.cascade ?? [])
    .filter((c) => c.unit === unit)
    .slice(0, 1)
    .map((c) => c.way + (c.by ? `:${c.by}` : ""))
    .join();

/**
 * The reasons to report afterwards of the entries of a kind.
 *
 * @param run - the run
 * @param kind - the kind of entry
 * @returns each entry's reasons joined by "+", ":unverified" when its basis failed
 */
export const reported = (run: ImplementRun, kind: string): string =>
  (run.out?.reportAfterwards ?? [])
    .filter((x) => x.kind === kind)
    .map((x) => x.reportAfterwards.join("+") + (x.unverified ? ":unverified" : ""))
    .join();

/**
 * The plan changes of the result, one string.
 *
 * @param run - the run
 * @returns the changes
 */
export const changes = (run: ImplementRun): string =>
  (run.out?.planChanges ?? []).map((c) => c.change.join("; ")).join(" | ");

/**
 * The JSON that a runner prompt pipes into its tool.
 *
 * @param c - the call
 * @returns the input
 */
export const unitJson = (c: Call | undefined): Record<string, unknown> =>
  JSON.parse(/<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(c?.prompt ?? "")?.[1] ?? "{}");

/** A heavy job: an implementer, a fixer, the checks, a measurement or a bench. */
export const isHeavy = (c: Call): boolean =>
  /^(impl|fix|checks|measure|bench) /.test(c.label) || c.label.startsWith("measure");
/** The agents that run code, by their role, with the auditor and the check and worktree runners. */
export const isExec = (c: Call): boolean =>
  ["implementer", "fixer", "measurer"].includes(c.opts.role ?? "") ||
  /^(audit|checks|worktree) /.test(c.label);

/**
 * After two failures of one agent the recovery role is called, and the run records the event.
 *
 * @param run - the run
 * @param failed - the labels of the agent that failed
 */
export function expectRecoveredAfterTwoFailures(run: ImplementRun, failed: RegExp): void {
  const all = labels(run);
  const at = all.findIndex((x) => failed.test(x) && x.endsWith(" retry"));
  expect(at).toBeGreaterThanOrEqual(0);
  expect(
    all.findIndex((x, i) => i > at && /^recover \S+ two-failures-of-one-agent$/.test(x)),
  ).toBeGreaterThan(at);
  expect(run.out?.recovery.some((r) => r.event === "two failures of one agent")).toBe(true);
}
