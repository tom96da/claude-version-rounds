// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { ReadEntry } from "../core/reads.ts";
import { readCheck, readsSchema } from "../core/reads.ts";
import { REPO } from "./config.ts";
import { args } from "./input.ts";

/** The `reads` field of a designer's reply. */
export const READS = readsSchema('"start-end" for a file the prompt names in part');
/** The calls of each design whose reply failed the reading check twice. */
export const readFailures: Record<string, { label: string; reasons: string[] }[]> = {};
/** The labels of the calls of each design whose reading check gave no answer. */
export const readUnchecked: Record<string, string[]> = {};
/** The count of reading checks of each design. */
export const rcSeq: Record<string, number> = {};
/** The reading check of a reply, numbered by design. */
export const checkReads = (
  letter: string | undefined,
  expected: ReadEntry[],
  reads: unknown[] | undefined,
  phaseTitle: string | undefined,
) => {
  const n = (rcSeq[String(letter)] = (rcSeq[String(letter)] || 0) + 1);
  return readCheck({
    label: `readcheck ${letter} ${n}`,
    phase: phaseTitle,
    repo: REPO,
    checker: `${REPO}/${args.toolsDir}/check-reads.mjs`,
    expected,
    reads,
  });
};
