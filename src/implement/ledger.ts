// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { LedgerAnswer, LedgerPlace } from "../core/ledger.ts";
import { appendByRunner } from "../core/ledger.ts";
import { LEDGER, REPO, TOOLS } from "./config.ts";

/** The decision record of the run and the tool that appends to it. */
export const LEDGER_PLACE: LedgerPlace = {
  tool: `${TOOLS}/verify-basis.mjs`,
  root: REPO,
  file: LEDGER,
};

/**
 * Has a runner append a decision that no decision agent appended itself. verify-basis.mjs checks
 * the cited files, lines and measurement ids, locks the record and picks the id; a basis that does
 * not hold makes the decision provisional.
 *
 * @param q - the unit or stage that asked, and the question
 * @param d - the answer
 * @param reasons - the reasons of "report afterwards" that the answer does not carry
 * @returns the entry, or null when nothing was appended
 */
export function appendLedger(
  q: { unit: string; question: string },
  d: LedgerAnswer,
  reasons: string[] = [],
) {
  return appendByRunner(`ledger ${q.unit}`, "Decide", LEDGER_PLACE, q.unit, q.question, d, reasons);
}
