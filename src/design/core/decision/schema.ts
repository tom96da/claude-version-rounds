// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { READS } from "../../reading.ts";

/**
 * The decision agent always decides. Outcome "impossible" (a feature to realize is technically
 * impossible at all) is the only answer that reaches the owner, and only on a verified basis.
 */
export const DECIDE_SCHEMA = {
  type: "object",
  properties: {
    outcome: { enum: ["decided", "impossible", "measure", "advice"] },
    adviceRequest: { type: "string" },
    measureRequests: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          what: { type: "string" },
          decides: { type: "string" },
        },
        required: ["id", "what", "decides"],
      },
    },
    decision: { type: "string" },
    basis: { type: "string" },
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          file: { type: "string" },
          line: { type: "number" },
          quote: { type: "string" },
        },
        required: ["file", "quote"],
      },
    },
    measurements: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, file: { type: "string" } },
        required: ["id", "file"],
      },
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
          option: { type: "string" },
          why: { type: "string", description: "why it was rejected, or why it was chosen" },
        },
        required: ["option", "why"],
      },
      description: "for a method question: the options considered (at least two)",
    },
    proposedStandard: { type: "string" },
    reads: READS,
    designs: {
      type: "array",
      items: { type: "string" },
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
    "reads",
  ],
};
/** The last round of a question can only decide */
export const DECIDE_LAST = {
  ...DECIDE_SCHEMA,
  properties: { ...DECIDE_SCHEMA.properties, outcome: { enum: ["decided", "impossible"] } },
};
export const LEDGER_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    note: { type: "string" },
    entry: { type: "string" },
    verify: { type: "string" },
  },
  required: ["ok", "note", "verify"],
};
