// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { ReadCheckForm } from "../core/reads.ts";
import { readCheck, readsSchema } from "../core/reads.ts";
import { REPO } from "./config.ts";

/** The `reads` field of a designer's reply. */
export const READS = readsSchema('"start-end" for a file the prompt names in part');
export const readFailures = {};
export const rcSeq = {};
export const READCHECK_SCHEMA = {
  type: "object",
  properties: { output: { type: "string" } },
  required: ["output"],
};
/** The reply of the runner of a reading check. */
const READ_CHECK: ReadCheckForm = {
  field: "output",
  schema: READCHECK_SCHEMA,
  ask: 'as "output"',
  closing: "\nFinal reply: the schema.",
};
/** The reading check of a reply, numbered by design. */
export const checkReads = (letter, expected, reads, phaseTitle) => {
  const n = (rcSeq[letter] = (rcSeq[letter] || 0) + 1);
  return readCheck({
    label: `readcheck ${letter} ${n}`,
    phase: phaseTitle || "Review",
    repo: REPO,
    checker: `${REPO}/${args.toolsDir}/check-reads.mjs`,
    expected,
    reads,
    form: READ_CHECK,
  });
};
