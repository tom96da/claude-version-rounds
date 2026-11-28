// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { REPO } from "../config.ts";
import { run } from "./run.ts";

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
  const r = await run(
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
