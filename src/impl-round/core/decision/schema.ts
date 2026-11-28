// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { STR } from "../../schemas.ts";
import { ENDED } from "./rules.ts";

/**
 * A basis is a quoted passage (file, line, quote) or a measurement (request id and its result
 * file). The confidence is not reported: the script derives it from whether verify-basis.mjs could
 * verify the basis. The answer forms follow the design round (roles/decider.md): questionKind,
 * approval for an approval question, options for a method question, and the outcome "impossible"
 * for a feature that is technically impossible at all.
 */
export const DECIDE_SCHEMA = {
  type: "object",
  properties: {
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
    needsMac: { type: "boolean" },
    importantKind: {
      type: "string",
      description:
        "the IMPORTANT KIND of the project rules that the decision changes, empty for any other decision",
    },
    designChange: {
      type: "string",
      description:
        "the design whose purpose or specification the decision changes, and what changes; empty when none changes",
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
    units: {
      type: "array",
      items: STR,
      description: "for impossible: the units that depend on the feature",
    },
    proposedStandard: STR,
    codeChange: STR,
    measureRequests: {
      type: "array",
      items: {
        type: "object",
        properties: { id: STR, what: STR, decides: STR },
        required: ["id", "what", "decides"],
      },
    },
  },
  required: [
    "outcome",
    "decision",
    "basis",
    "citations",
    "measurements",
    "provisional",
    "needsMac",
    "importantKind",
    "designChange",
    "questionKind",
    "approval",
    "options",
    "units",
    "proposedStandard",
    "measureRequests",
  ],
};
export const LEDGER_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" }, note: STR, entry: STR, verify: STR },
  required: ["ok", "note", "verify"],
};
/** The last round can only decide: no measurement and no advice is left */
export const DECIDE_LAST = {
  ...DECIDE_SCHEMA,
  properties: { ...DECIDE_SCHEMA.properties, outcome: { enum: ENDED } },
};
