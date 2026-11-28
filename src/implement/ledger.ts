// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runTool, stdin } from "../core/runner.ts";
import { LEDGER, REPO, TOOLS } from "./config.ts";
import { VERIFY_TOOL_SCHEMA } from "./schemas.ts";

// ---------- decision agent ----------
/** The count of decisions of each unit. */
export const qSeq: Record<string, number> = {};
/** What the decision record takes of an answer. */
export interface LedgerAnswer {
  /** The decision. */
  decision: string;
  /** What it rests on. */
  basis?: string;
  /** The quoted passages of the basis. */
  citations?: { file: string; line?: number; quote: string }[];
  /** The measurements of the basis. */
  measurements?: { id: string; file: string }[];
  /** Whether the decision is provisional. */
  provisional?: boolean;
  /** The important kind of the project rules that the decision changes. */
  importantKind?: string;
  /** The options a method question considered. */
  options?: { option: string; why: string }[];
  /** The line of a standard the decision proposes. */
  proposedStandard?: string;
  /** Decided or impossible. */
  outcome?: string;
  /** The decision was made by the recovery role. */
  recovery?: boolean;
}
/**
 * Verify-basis.mjs checks the cited files, lines and measurement ids and appends the entry to the
 * decision record itself, so the ledger call is a runner call. A basis that does not hold makes the
 * decision provisional. Call it only inside oneDecision, so two appends never pick the same id.
 * reasons: the reasons of "report afterwards" other than provisional.
 */
export const appendLedger = async (
  q: { unit: string; question: string },
  d: LedgerAnswer,
  reasons: string[] = [],
) => {
  const input = {
    citations: d.citations || [],
    measurements: d.measurements || [],
    entry: {
      from: q.unit,
      question: q.question,
      decision: d.decision,
      basis: d.basis || "",
      provisional: !!d.provisional,
      reportAfterwards: reasons,
      importantKind: d.importantKind || "",
      options: d.options || [],
      proposedStandard: d.proposedStandard || "",
      impossible: d.outcome === "impossible",
      recovery: !!d.recovery,
    },
  };
  const v = await runTool(
    `ledger ${q.unit}`,
    `node ${TOOLS}/verify-basis.mjs ${REPO} --append ${LEDGER}${stdin("UNIT_JSON", input)}`,
    VERIFY_TOOL_SCHEMA,
    "Decide",
  );
  if (!v || !v.entry) return null;
  return {
    ok: true,
    entry: v.entry,
    basisVerified: v.ok === true,
    unverified: (v.items || []).filter((x) => !x.ok).map((x) => `${x.item}: ${x.reason}`),
  };
};
