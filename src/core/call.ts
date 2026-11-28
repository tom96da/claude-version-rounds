// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendedText } from "./ledger.ts";
import type { Model } from "./limit.ts";
import type { ReadEntry, ReadResult } from "./reads.ts";
import { readsText } from "./reads.ts";
import type { RunOptions, WithSchema } from "./run.ts";
import type { FromSchema } from "./schema.ts";
import { field } from "./schema.ts";

/** The options of a call whose reading is checked. */
export interface CallOptions extends RunOptions {
  /** The reading list of the prompt; without it the reply is not checked. */
  reads?: ReadEntry[];
}

/** Calls one agent and returns its reply in the form of the schema, or null. */
export type AgentCall<O> = <const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<O, S>,
) => Promise<FromSchema<S> | null>;

/** How a round runs, checks and records a call whose reading is checked. */
export interface CallForm<O extends CallOptions> {
  /** Makes the call and its reread. */
  run: AgentCall<O>;
  /** Checks the `reads` of a reply; `again` marks the reply of the reread. */
  check: (opts: O, reads: unknown[] | undefined, again: boolean) => Promise<ReadResult>;
  /** Records a call whose reply failed the check twice. */
  failed: (opts: O, reasons: string[]) => void;
  /** Records a call whose reading check gave no answer, so its reply is used unchecked. */
  unchecked: (opts: O) => void;
  /** Whether the first reply stopped early to ask, so it is returned unchecked. */
  asking: (out: unknown, opts: O) => boolean;
  /** Whether the reply of the reread stopped early to ask, so it is returned unchecked. */
  rereadAsking: (out: unknown) => boolean;
  /** The words after "Read those files whole now" in the reread request. */
  rereadHint: string;
}

/**
 * Calls one agent and checks the files its reply says it read. A failed check gets one
 * "<label> reread" call; a second failure is recorded and the reply is used as it is. A check that
 * gave no answer is recorded, and the reply it was to check is used.
 *
 * @param form - how the round runs, checks and records the call
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @param tail - the text after the reading request at the end of the prompt
 * @returns the reply that is used, or null when the agent gave none
 */
export async function call<O extends CallOptions, const S extends object>(
  form: CallForm<O>,
  model: Model,
  prompt: string,
  opts: WithSchema<O, S>,
  tail = "",
): Promise<FromSchema<S> | null> {
  const full = prompt + (opts.reads ? readsText(opts.reads) : "") + tail;
  const out = await form.run(model, full, opts);
  if (out === null) return null;
  if (!opts.reads || form.asking(out, opts)) return out;
  const first = await form.check(opts, readsOf(out), false);
  if (!first.ran) form.unchecked(opts);
  if (first.ok || !first.ran) return out;
  const again = await form.run(
    model,
    `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now${form.rereadHint}, then do the task again and reply with the full schema.${appendedText(out)}`,
    { ...opts, label: `${opts.label} reread` },
  );
  if (again === null) {
    form.failed(opts, first.reasons);
    return out;
  }
  if (form.rereadAsking(again)) return again;
  const second = await form.check(opts, readsOf(again), true);
  if (!second.ran) form.unchecked(opts);
  else if (!second.ok) form.failed(opts, second.reasons);
  return again;
}

/**
 * The `reads` field of a reply.
 *
 * @param out - the reply
 * @returns the list of files read, or undefined when the reply has none
 */
function readsOf(out: unknown) {
  const reads = field(out, "reads");
  return Array.isArray(reads) ? (reads as unknown[]) : undefined;
}
