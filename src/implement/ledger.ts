// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { LEDGER, REPO, TOOLS } from "./config.ts";
import { unitCommit } from "./core/runner.ts";

// ---------- decision agent ----------
export const qSeq = {};
/**
 * Verify-basis.mjs checks the cited files, lines and measurement ids and appends the entry to the
 * decision record itself, so the ledger call is a runner call. A basis that does not hold makes the
 * decision provisional. Call it only inside oneDecision, so two appends never pick the same id.
 * reasons: the reasons of "report afterwards" other than provisional.
 */
export const appendLedger = async (q, d, reasons = []) => {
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
  const v = await unitCommit(
    `ledger ${q.unit}`,
    "Decide",
    `${REPO} --append ${LEDGER}`,
    input,
    `${TOOLS}/verify-basis.mjs`,
  );
  if (!v.entry) return null;
  return {
    ok: true,
    entry: v.entry,
    basisVerified: v.ok === true,
    unverified: (v.items || []).filter((x) => !x.ok).map((x) => `${x.item}: ${x.reason}`),
  };
};
