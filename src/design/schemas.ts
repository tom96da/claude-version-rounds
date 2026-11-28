// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DECIDE_FIELDS, decideLast, PREVIOUS, STR, STRS } from "#core";

import { ASK_KINDS } from "./config.ts";

/** What a designer asks the adviser. */
export const ASKS = {
  type: "array",
  items: {
    type: "object",
    properties: { kind: { enum: ASK_KINDS }, question: STR, context: STR },
    required: ["kind", "question", "context"],
  },
} as const;
export const DESIGN_FIELD = {
  type: "string",
  description:
    'the letter of the design that must change (default: the reviewed design), U for the units, or "plan"',
} as const;
export const FINDING = {
  type: "object",
  properties: { content: STR, evidence: STR, design: DESIGN_FIELD },
  required: ["content", "evidence"],
} as const;
export const SCORE = {
  type: "number",
  minimum: 1,
  maximum: 10,
  description: "frequency times severity, 1 to 10, by the anchors of the prompt",
} as const;
/**
 * Kind finding is a problem to fix; kind suggestion is an idea (developer experience, performance)
 * with its expected effect, which starts no review round and is never unresolved when declined.
 */
export const SCORED = {
  type: "object",
  properties: {
    content: STR,
    evidence: STR,
    design: DESIGN_FIELD,
    kind: { enum: ["finding", "suggestion"] },
    effect: { type: "string", description: "for a suggestion: the expected effect" },
    score: SCORE,
    scoreReason: STR,
  },
  required: ["content", "evidence", "kind", "score", "scoreReason"],
} as const;
export const WRITE_SCHEMA = {
  type: "object",
  properties: {
    file: STR,
    openQuestions: {
      type: "array",
      items: {
        type: "object",
        properties: { title: STR, recommendation: STR },
        required: ["title"],
      },
    },
    measureRequests: { type: "number" },
    rejected: {
      type: "array",
      items: {
        type: "object",
        properties: { finding: STR, evidence: STR },
        required: ["finding", "evidence"],
      },
    },
    asks: ASKS,
  },
  required: ["file", "openQuestions"],
} as const;
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    report: STR,
    production: { type: "array", items: SCORED },
    other: { type: "array", items: FINDING },
    previous: PREVIOUS,
    unmeasured: STRS,
  },
  required: ["report", "production", "other", "previous", "unmeasured"],
} as const;
export const WHOLE_SCHEMA = {
  type: "object",
  properties: {
    report: STR,
    production: { type: "array", items: { ...SCORED, required: [...SCORED.required, "design"] } },
    other: { type: "array", items: { ...FINDING, required: [...FINDING.required, "design"] } },
    previous: PREVIOUS,
    unmeasured: STRS,
  },
  required: ["report", "production", "other", "previous", "unmeasured"],
} as const;
/** The fixer answers every finding id with fixed or rejected and its evidence. */
export const FIX_SCHEMA = {
  ...WRITE_SCHEMA,
  properties: {
    ...WRITE_SCHEMA.properties,
    resolutions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: STR,
          resolution: { enum: ["fixed", "rejected"] },
          evidence: { type: "string", minLength: 1 },
        },
        required: ["id", "resolution", "evidence"],
      },
    },
  },
  required: [...WRITE_SCHEMA.required, "resolutions"],
} as const;
export const MEASURE_SCHEMA = {
  type: "object",
  properties: {
    answered: { type: "number" },
    resultFile: STR,
    notMeasured: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: STR,
          why: STR,
          handout: { type: "boolean" },
        },
        required: ["id", "why", "handout"],
      },
    },
  },
  required: ["answered", "notMeasured"],
} as const;
/**
 * What a fixer returns after it applied measured results, with the elements of the design
 * it changed.
 */
export const APPLY_MEASURE_SCHEMA = {
  ...WRITE_SCHEMA,
  properties: {
    ...WRITE_SCHEMA.properties,
    changed: {
      type: "array",
      items: { enum: ["testViewpoints", "specification", "approach"] },
      description:
        "the elements of the design that the results changed; empty when they only confirm claims",
    },
  },
  required: [...WRITE_SCHEMA.required, "changed"],
} as const;
/**
 * The designs are written in parallel and the whole review is late, so duplicates would survive
 * several rounds. One reconciler compares the designs right after the writers; each shared item
 * becomes a question (kind "shared") for the decision agent, and the fixers of the designs that it
 * names apply the decision.
 */
export const RECONCILE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: STR,
          definedIn: STRS,
          neededBy: STRS,
          ownerProposal: STR,
          reason: STR,
        },
        required: ["name", "definedIn", "neededBy", "ownerProposal", "reason"],
      },
    },
  },
  required: ["items"],
} as const;
/**
 * The decision agent always decides. Outcome "impossible" (a feature to realize is technically
 * impossible at all) is the only answer that reaches the owner, and only on a verified basis.
 */
export const DECIDE_SCHEMA = {
  type: "object",
  properties: {
    outcome: DECIDE_FIELDS.outcome,
    adviceRequest: DECIDE_FIELDS.adviceRequest,
    measureRequests: DECIDE_FIELDS.measureRequests,
    decision: DECIDE_FIELDS.decision,
    basis: DECIDE_FIELDS.basis,
    citations: DECIDE_FIELDS.citations,
    measurements: DECIDE_FIELDS.measurements,
    provisional: DECIDE_FIELDS.provisional,
    importantKind: DECIDE_FIELDS.importantKind,
    questionKind: DECIDE_FIELDS.questionKind,
    approval: DECIDE_FIELDS.approval,
    options: DECIDE_FIELDS.options,
    proposedStandard: DECIDE_FIELDS.proposedStandard,
    ledger: DECIDE_FIELDS.ledger,
    designs: {
      type: "array",
      items: STR,
      description:
        "the letters of the designs whose fixer applies the decision (for impossible: the design and every design that depends on the feature)",
    },
  },
  required: [
    "outcome",
    "decision",
    "basis",
    "citations",
    "measurements",
    "provisional",
    "importantKind",
    "questionKind",
    "approval",
    "options",
    "proposedStandard",
    "designs",
    "measureRequests",
  ],
} as const;
/** The last round of a question can only decide, since no measurement and no advice is left. */
export const DECIDE_LAST = decideLast(DECIDE_SCHEMA);
