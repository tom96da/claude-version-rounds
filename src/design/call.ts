// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { CallForm, CallOptions } from "../core/call.ts";
import { call } from "../core/call.ts";
import type { Model } from "../core/limit.ts";
import type { WithSchema } from "../core/run.ts";
import { phaseOf, run } from "../core/run.ts";
import { count } from "../core/schema.ts";
import { checkReads, readFailures, readUnchecked } from "./reading.ts";

/** The options of a designer's call. */
export interface DesignCallOptions extends CallOptions {
  /** The letter of the design; a call without one is checked under the key "undefined". */
  letter?: string;
  /** The designs whose record a failed reading check goes to, by default the letter. */
  owners?: string[];
  /** Whether the designer may return "asks". */
  asks?: boolean;
  /** False keeps the asks of the reply from being served. */
  serve?: boolean;
}

/**
 * The reading check of a designer's call; a second failure and a check that gave no answer go to
 * the record of each owner.
 */
const DESIGN_CALL: CallForm<DesignCallOptions> = {
  run,
  check: (opts, reads) => checkReads(opts.letter, opts.reads || [], reads, phaseOf(opts)),
  failed: (opts, reasons) => {
    for (const x of opts.owners || [opts.letter])
      (readFailures[String(x)] ||= []).push({ label: opts.label, reasons });
  },
  unchecked: (opts) => {
    for (const x of opts.owners || [opts.letter])
      (readUnchecked[String(x)] ||= []).push(opts.label);
  },
  asking: (out, opts) => !!opts.asks && opts.serve !== false && count(out, "asks") > 0,
  rereadAsking: () => false,
  rereadHint: " (the part named, for a file read in part)",
};

/**
 * Calls a writer, reviewer or fixer and checks the reading of its reply.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @param tail - the text at the end of the prompt
 * @returns the reply that is used, or null when the agent gave none
 */
export const checkedCall = <const S extends object>(
  model: Model,
  prompt: string,
  opts: WithSchema<DesignCallOptions, S>,
  tail = "",
) => call(DESIGN_CALL, model, prompt, opts, tail);
