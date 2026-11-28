// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { FromSchema } from "../core/schema.ts";
import { call } from "./asks.ts";
import { DIR, FLOW, GOAL, RECONCILER_MODEL, RECONCILER_RULES, REPO, U } from "./config.ts";
import { copyFor } from "./feedback.ts";
import { args } from "./input.ts";
import { RECONCILE_SCHEMA } from "./schemas.ts";
import { live } from "./state.ts";

/** An item more than one design defines or needs. */
export type SharedItem = FromSchema<typeof RECONCILE_SCHEMA>["items"][number];
/** The shared items waiting for a decision. */
export const sharedQ: SharedItem[] = [];
export const reconcileReport = { ran: false, failed: false, items: [] as SharedItem[] };
export const reconcile = async () => {
  const designs = live().filter((s) => s.letter !== U);
  if (designs.length < 2) return;
  phase("Reconcile");
  reconcileReport.ran = true;
  await copyFor("whole", "Reconcile");
  const files = designs.map((s) => `${DIR}/${s.file}`);
  const r = await call(
    RECONCILER_MODEL,
    `Work in ${REPO}. You are the reconciler of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/reconciler.md whole, then the project rules of your role: ${RECONCILER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole. ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
The design files: ${files.join(", ")}.
Final reply: the schema.`,
    {
      label: "reconcile",
      role: "reconciler",
      schema: RECONCILE_SCHEMA,
      letter: "whole",
      owners: designs.map((s) => s.letter),
      reads: [
        `${FLOW}/roles/common.md`,
        `${FLOW}/roles/reconciler.md`,
        ...RECONCILER_RULES,
        GOAL,
        ...files,
      ].map((file) => ({ file })),
    },
  );
  if (!r) {
    reconcileReport.failed = true;
    return;
  }
  for (const it of r.items) {
    reconcileReport.items.push(it);
    sharedQ.push(it);
  }
};
