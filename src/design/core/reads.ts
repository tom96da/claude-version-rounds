// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { once } from "../../core/run.ts";
import { REPO } from "../config.ts";

// ---------- reading check and adviser ----------
export const READS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      file: { type: "string" },
      part: { type: "string", description: '"start-end" for a file the prompt names in part' },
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
export const readsText = (files) =>
  `\nIn "reads", list every file you read, each with linesRead, totalLines and a quote of one line from the second half of the file (for a file read in part, give "part" as "start-end" and quote from the second half of that part). It holds at least the reading list of this prompt: ${files.map((f) => (f.part ? `${f.file} lines ${f.part}` : f.file)).join(", ")}. A script checks the counts and the quote against the files.`;
export const readFailures = {};
export const rcSeq = {};
export const READCHECK_SCHEMA = {
  type: "object",
  properties: { output: { type: "string" } },
  required: ["output"],
};
export const readCheck = async (letter, expected, reads, phaseTitle) => {
  const n = (rcSeq[letter] = (rcSeq[letter] || 0) + 1);
  const r = await once(
    "haiku",
    `Work in ${REPO}. Edit nothing. Run this command exactly as written and return its output (one JSON line), unchanged, as "output":
node ${REPO}/${args.toolsDir}/check-reads.mjs ${REPO} <<'READS_JSON'
${JSON.stringify({ expected, reads: reads || [] })}
READS_JSON
Final reply: the schema.`,
    { label: `readcheck ${letter} ${n}`, phase: phaseTitle || "Review", schema: READCHECK_SCHEMA },
  );
  // a check that could not run does not hold the round up
  if (!r) return { ok: true, reasons: [] };
  let v = null;
  try {
    v = JSON.parse(String(r.output).trim().split("\n").pop());
  } catch {}
  if (!v) return { ok: false, reasons: [`the checker gave no JSON: ${r.output}`] };
  return {
    ok: v.ok === true,
    reasons: (v.items || []).filter((x) => !x.ok).map((x) => `${x.file}: ${x.reason}`),
  };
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
    const first = await readCheck(opts.letter, opts.reads, out.reads, opts.phase);
    if (!first.ok) {
      const again = await once(
        model,
        `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now (the part named, for a file read in part), then do the task again and reply with the full schema.`,
        { ...opts, label: `${opts.label} reread` },
      );
      const second = again
        ? await readCheck(opts.letter, opts.reads, again.reads, opts.phase)
        : first;
      if (again) out = again;
      if (!second.ok)
        for (const x of opts.owners || [opts.letter])
          (readFailures[x] ||= []).push({ label: opts.label, reasons: second.reasons });
    }
  }
  return out;
};
