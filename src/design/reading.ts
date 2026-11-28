// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { ReadCheckForm } from "../core/reads.ts";
import { readCheck, readsSchema, readsText } from "../core/reads.ts";
import { once } from "../core/run.ts";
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
const checkReads = (letter, expected, reads, phaseTitle) => {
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
/**
 * A writer, reviewer or fixer that gives no answer is run once more (opts.retry false: not). A
 * review keeps its label after "retry " so that its round is counted once; any other label gets "
 * retry" at the end. with opts.reads (the files the prompt names), the reply's "reads" is checked
 * by check-reads.mjs; a failed check gets one "<label> reread" call of the same designer, and a
 * second failure is recorded in readFailures and the reply is used as it is. tail ends the prompt.
 */
export const checkedCall = async (model, prompt, opts, tail = "") => {
  const full = prompt + (opts.reads ? readsText(opts.reads) : "") + tail;
  let out = await once(model, full, opts);
  if (!out && opts.retry !== false) {
    const label = /^(review|whole review) /.test(opts.label)
      ? `retry ${opts.label}`
      : `${opts.label} retry`;
    out = await once(model, full, { ...opts, label });
  }
  if (!out) return null;
  // A reply that asks the adviser has stopped early: it is not read-checked. The reply that continues with the advice is.
  const asking = opts.asks && opts.serve !== false && (out.asks || []).length > 0;
  if (opts.reads && !asking) {
    const first = await checkReads(opts.letter, opts.reads, out.reads, opts.phase);
    if (!first.ok) {
      const again = await once(
        model,
        `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now (the part named, for a file read in part), then do the task again and reply with the full schema.`,
        { ...opts, label: `${opts.label} reread` },
      );
      const second = again
        ? await checkReads(opts.letter, opts.reads, again.reads, opts.phase)
        : first;
      if (again) out = again;
      if (!second.ok)
        for (const x of opts.owners || [opts.letter])
          (readFailures[x] ||= []).push({ label: opts.label, reasons: second.reasons });
    }
  }
  return out;
};
