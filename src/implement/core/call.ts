// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../../core/limit.ts";
import type { RunOptions } from "../../core/run.ts";
import { run } from "../run.ts";
import { readCheck, readFailures, readsText, withReads } from "./reads.ts";

/**
 * A reply that asks (questions, adviser requests, the outcome "advice") has stopped early: it is
 * served first and not checked, and the reply that continues with the answer is. A failed check
 * gets one "<label> reread" call; a second failure is recorded in readFailures and the reply is
 * used as it is.
 */
export const asking = (out) =>
  (out.questions || []).length > 0 ||
  (out.adviceRequests || []).length > 0 ||
  out.outcome === "advice";
export const call = async (
  model: Model,
  prompt: string,
  { reads, ...opts }: RunOptions & { reads: string[]; schema: object },
) => {
  const full = prompt + readsText(reads);
  const o = { ...opts, schema: withReads(opts.schema) };
  const out = await run(model, full, o);
  if (!out || asking(out)) return out;
  const first = await readCheck(opts.label, reads, out.reads, opts.phase);
  if (first.ok) return out;
  const again = await run(
    model,
    `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now, then do the task again and reply with the full schema.`,
    { ...o, label: `${opts.label} reread` },
  );
  if (again && asking(again)) return again;
  const second = again
    ? await readCheck(`${opts.label} reread`, reads, again.reads, opts.phase)
    : first;
  if (!second.ok) readFailures.push({ label: opts.label, reasons: second.reasons });
  return again || out;
};
