// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { VERIFY_TOOL_SCHEMA } from "./ledger.ts";
import type { ObjectSchema } from "./reads.ts";

/** A decision answer as the rules read it. */
export interface Answer {
  /** What the answer does: decide, declare impossible, measure first or ask the adviser. */
  outcome?: string;
  /** The quoted passages the decision rests on. */
  citations?: unknown[];
  /** The measurements the decision rests on. */
  measurements?: unknown[];
  /** Whether the question asks for an approval, a method or a fact. */
  questionKind?: string;
  /** The answer to an approval question. */
  approval?: string;
  /** The options a method question considered. */
  options?: unknown[];
  /** The important kind of the project rules that the decision changes. */
  importantKind?: string;
  /** The design whose purpose or specification the decision changes. */
  designChange?: string;
}

/** The outcomes that end a question. */
export const ENDED = ["decided", "impossible"] as const;

/**
 * Whether an outcome ends a question.
 *
 * @param outcome - the outcome of an answer
 * @returns true for decided and impossible
 */
export function ended(outcome: unknown) {
  return (ENDED as readonly unknown[]).includes(outcome);
}

/**
 * The form of a question that identifies it: trimmed, its white space folded and in lower case.
 *
 * @param text - the question
 * @returns the key of the question
 */
export function qKey(text: string) {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether an answer rests on a quoted passage or a measurement.
 *
 * @param d - the answer
 * @returns true when it has a basis
 */
export function hasBasis(d: Answer) {
  return (d.citations || []).length + (d.measurements || []).length > 0;
}

/**
 * What is wrong with the form of an answer (roles/decider.md): an approval is yes or no, and a
 * method names the options considered.
 *
 * @param d - the answer, or null when none came
 * @param needsApproval - whether the question is an approval whatever kind the answer gives it
 * @returns the problem, or an empty string when the form holds
 */
export function formProblem(d: Answer | null, needsApproval: boolean) {
  if (!d || !ended(d.outcome)) return "";
  if (
    (d.questionKind === "approval" || needsApproval) &&
    !["yes", "no"].includes(String(d.approval))
  )
    return 'an approval question is answered with approval "yes" or "no"';
  if (d.questionKind === "method" && (d.options || []).length < 2)
    return "a method question names the options considered (at least two) with the reason for each";
  return "";
}

/**
 * The reasons of "report afterwards" (roles/decider.md), provisional first.
 *
 * @param provisional - whether the decision is provisional
 * @param d - the answer
 * @returns the reasons, empty when the owner need not read the decision
 */
export function reportReasons(provisional: boolean, d: Answer) {
  return [
    ...(provisional ? ["provisional"] : []),
    ...(d.importantKind ? ["important kind"] : []),
    ...(d.approval === "no" ? ["approval no"] : []),
    ...(d.designChange ? ["design change"] : []),
  ];
}

const STR = { type: "string" } as const;

/**
 * The fields of a decision answer that both rounds ask for. A basis is a quoted passage (file,
 * line, quote) or a measurement (request id and its result file). The outcome "impossible" is for
 * a feature that is technically impossible at all.
 */
export const DECIDE_FIELDS = {
  outcome: { enum: ["decided", "impossible", "measure", "advice"] },
  adviceRequest: STR,
  decision: STR,
  basis: STR,
  citations: {
    type: "array",
    items: {
      type: "object",
      properties: { file: STR, line: { type: "number" }, quote: STR },
      required: ["file", "quote"],
    },
  },
  measurements: {
    type: "array",
    items: { type: "object", properties: { id: STR, file: STR }, required: ["id", "file"] },
  },
  provisional: { type: "boolean" },
  importantKind: {
    type: "string",
    description:
      "the IMPORTANT KIND of the project rules that the decision changes, empty for any other decision",
  },
  questionKind: { enum: ["approval", "method", "fact"] },
  approval: {
    enum: ["", "yes", "no"],
    description: "for an approval question: yes or no; empty for any other question",
  },
  options: {
    type: "array",
    items: {
      type: "object",
      properties: {
        option: STR,
        why: { type: "string", description: "why it was rejected, or why it was chosen" },
      },
      required: ["option", "why"],
    },
    description: "for a method question: the options considered (at least two)",
  },
  proposedStandard: STR,
  measureRequests: {
    type: "array",
    items: {
      type: "object",
      properties: { id: STR, what: STR, decides: STR },
      required: ["id", "what", "decides"],
    },
  },
  ledger: { ...VERIFY_TOOL_SCHEMA, description: "the JSON verify-basis.mjs printed on the append" },
} as const;

/**
 * The schema of the last round of a question, which can only decide.
 *
 * @param schema - the schema of a decision answer
 * @returns the schema whose outcome ends the question
 */
export function decideLast<S extends ObjectSchema>(schema: S) {
  return {
    ...schema,
    properties: { ...schema.properties, outcome: { enum: ENDED } },
  } as Omit<S, "properties"> & {
    properties: Omit<S["properties"], "outcome"> & { outcome: { enum: typeof ENDED } };
  };
}
