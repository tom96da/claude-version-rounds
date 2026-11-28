// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { copyFor } from "#core";
import type { FromSchema } from "#core";

import { call } from "./asks.ts";
import { DIR, FLOW, GOAL, RECONCILER_MODEL, RECONCILER_RULES, REPO, U } from "./config.ts";
import { args } from "./input.ts";
import { RECONCILE_SCHEMA } from "./schemas.ts";
import { live } from "./state.ts";

/** An item more than one design defines or needs. */
export type SharedItem = FromSchema<typeof RECONCILE_SCHEMA>["items"][number];
/** The shared items waiting for a decision. */
export const sharedQ: SharedItem[] = [];
/** Whether the reconciler ran, whether it failed, and the items it found. */
export const reconcileReport = { ran: false, failed: false, items: [] as SharedItem[] };
/**
 * One reconciler compares the written designs for shared items before their first review. Each item
 * becomes a question of kind "shared" for the decision agent.
 */
export async function reconcile() {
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
}
