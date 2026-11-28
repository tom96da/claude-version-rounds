// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../../core/limit.ts";
import type { ObjectSchema } from "../../core/reads.ts";
import { readCheck, readsText, withReads } from "../../core/reads.ts";
import type { RunOptions } from "../../core/run.ts";
import { REPO, TOOLS } from "../config.ts";
import { READ_CHECK, readFailures } from "../reading.ts";
import { run } from "../run.ts";
import { READS } from "../schemas.ts";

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
  { reads, ...opts }: RunOptions & { reads: string[]; schema: ObjectSchema },
) => {
  const expected = reads.map((file) => ({ file }));
  const check = (label: string, got: unknown[] | undefined) =>
    readCheck({
      label: `readcheck ${label}`,
      phase: opts.phase,
      repo: REPO,
      checker: `${TOOLS}/check-reads.mjs`,
      expected,
      reads: got,
      form: READ_CHECK,
    });
  const full = prompt + readsText(expected);
  const o = { ...opts, schema: withReads(opts.schema, READS) };
  const out = await run(model, full, o);
  if (!out || asking(out)) return out;
  const first = await check(opts.label, out.reads);
  if (first.ok) return out;
  const again = await run(
    model,
    `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now, then do the task again and reply with the full schema.`,
    { ...o, label: `${opts.label} reread` },
  );
  if (again && asking(again)) return again;
  const second = again ? await check(`${opts.label} reread`, again.reads) : first;
  if (!second.ok) readFailures.push({ label: opts.label, reasons: second.reasons });
  return again || out;
};
