// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { AgentCall, CallForm, CallOptions } from "../core/call.ts";
import { call as checkedCall } from "../core/call.ts";
import type { Model } from "../core/limit.ts";
import type { ObjectSchema } from "../core/reads.ts";
import { readCheck, withReads } from "../core/reads.ts";
import type { RunOptions, WithSchema } from "../core/run.ts";
import { phaseOf, run } from "../core/run.ts";
import { count, field } from "../core/schema.ts";
import { REPO, TOOLS } from "./config.ts";
import { READ_CHECK, readFailures, readUnchecked } from "./reading.ts";
import { READS } from "./schemas.ts";

/**
 * A reply that asks (questions, adviser requests, the outcome "advice") has stopped early: it is
 * served first and not checked, and the reply that continues with the answer is.
 */
export const asking = (out: unknown) =>
  count(out, "questions") > 0 ||
  count(out, "adviceRequests") > 0 ||
  field(out, "outcome") === "advice";

/** Runs the call without its reading list in the agent options. */
const runUnread: AgentCall<CallOptions> = (model, prompt, opts) => {
  const o = { ...opts };
  delete o.reads;
  return run(model, prompt, o);
};

/** The reading check of a call; a second failure goes to the one list of the run. */
const IMPLEMENT_CALL: CallForm<CallOptions> = {
  run: runUnread,
  check: (opts, reads, again) =>
    readCheck({
      label: `readcheck ${opts.label}${again ? " reread" : ""}`,
      phase: phaseOf(opts),
      repo: REPO,
      checker: `${TOOLS}/check-reads.mjs`,
      expected: opts.reads || [],
      reads,
      form: READ_CHECK,
    }),
  failed: (opts, reasons) => readFailures.push({ label: opts.label, reasons }),
  unchecked: (opts) => readUnchecked.push(opts.label),
  asking: (out) => asking(out),
  rereadAsking: asking,
  rereadHint: "",
};

/**
 * Calls one agent, whose reply lists the files it read, and checks that reading.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call, with the paths the prompt names as `reads`
 * @returns the reply that is used, or null when the agent gave none
 */
export const call = <const S extends ObjectSchema>(
  model: Model,
  prompt: string,
  opts: WithSchema<RunOptions, S> & { reads: string[] },
) =>
  checkedCall(IMPLEMENT_CALL, model, prompt, {
    ...opts,
    schema: withReads(opts.schema, READS),
    reads: opts.reads.map((file) => ({ file })),
  });
