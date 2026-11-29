// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "./limit.ts";
import type { CheckReadsOutput, ObjectSchema, ReadEntry, WithReads } from "./reads.ts";
import {
  CHECK_READS,
  readResult,
  readsSchema,
  readsText,
  selfCheckText,
  withReads,
} from "./reads.ts";
import type { RunOptions, WithSchema } from "./run.ts";
import { run } from "./run.ts";
import type { FromSchema } from "./schema.ts";
import { count, field } from "./schema.ts";
import { callNonce, readToken } from "./token.ts";

/** The options of a call whose reading is checked. */
export interface CallOptions extends RunOptions {
  /** The reading list of the prompt. */
  reads: ReadEntry[];
  /** The design letter or the unit whose record a failed or unconfirmed reading check goes to. */
  scope: string;
  /** The scopes whose record a failed or unconfirmed reading check goes to, by default the scope. */
  owners?: string[];
}

/** A reply whose own reading check failed. The reply is used as it is. */
export interface ReadFailure {
  /** The design letter or the unit. */
  scope: string;
  /** The label of the call. */
  label: string;
  /** Why each file failed. */
  reasons: string[];
}

/** The calls whose reply returned a failed reading check. */
export const readFailures: ReadFailure[] = [];

/** A reply whose reading the script could not confirm. The reply is used as it is. */
export interface ReadUnconfirmed {
  /** The design letter or the unit. */
  scope: string;
  /** The label of the call. */
  label: string;
  /** `no reading check`, `no token` or `wrong token`. */
  reason: string;
}

/** The calls whose reply returned no failed check and not the token of a passing one. */
export const readUnconfirmed: ReadUnconfirmed[] = [];

/** The `reads` field of a reply. */
export const READS = readsSchema(
  '"start-end", or several joined by commas, for a file read in part',
);

/** Where the agent runs its reading check, and the nonce of the run. */
const place = { repo: "", checker: "", nonce: "" };

/**
 * Sets where the agent runs its reading check. Call it before the first agent.
 *
 * @param repo - the repository the checker reads
 * @param checker - the path of check-reads.mjs
 * @param nonce - the nonce of the run, which the nonce of each call is derived from
 */
export function setReadCheck(repo: string, checker: string, nonce: string) {
  place.repo = repo;
  place.checker = checker;
  place.nonce = nonce;
}

/**
 * Whether a reply stopped early to ask: questions, adviser requests, asks or the outcome "advice".
 *
 * @param out - the reply
 * @returns true when it asks
 */
export function asking(out: unknown) {
  return (
    count(out, "questions") > 0 ||
    count(out, "adviceRequests") > 0 ||
    count(out, "asks") > 0 ||
    field(out, "outcome") === "advice"
  );
}

/**
 * Calls one agent, which checks its own reading with check-reads.mjs before it starts the task and
 * returns the output as `readCheck`. A failed check goes to `readFailures`. Any other reply whose
 * `readCheck` lacks the token of the call's nonce and reading list goes to `readUnconfirmed`. The
 * reply is used in both cases. A reply that asks is returned unrecorded, and the reply that
 * continues is recorded.
 *
 * @param model - the model of the call
 * @param prompt - the prompt of the agent
 * @param opts - the options of the call
 * @param tail - the text after the reading request at the end of the prompt
 * @returns the reply that is used, or null when the agent gave none
 */
export async function call<const S extends ObjectSchema>(
  model: Model,
  prompt: string,
  opts: WithSchema<CallOptions, S>,
  tail = "",
): Promise<FromSchema<WithReads<S, typeof READS>> | null> {
  const { reads, scope: _scope, owners: _owners, ...rest } = opts;
  const withList = withReads(opts.schema, READS);
  const schema = { ...withList, properties: { ...withList.properties, readCheck: CHECK_READS } };
  const agentOpts = { ...rest, schema };
  const owners = opts.owners || [opts.scope];
  const nonce = callNonce(place.nonce, opts.label);
  const full =
    prompt + readsText(reads) + selfCheckText(place.checker, place.repo, nonce, reads) + tail;
  const out = await run(model, full, agentOpts);
  if (out === null) return null;
  if (asking(out)) return out;
  const own = field(out, "readCheck") as CheckReadsOutput | undefined;
  const result =
    own && typeof own.ok === "boolean" && readResult({ ...own, errors: own.errors || [] });
  const reason =
    !result || !result.ran
      ? "no reading check"
      : !own?.token
        ? "no token"
        : own.token !== readToken(nonce, reads)
          ? "wrong token"
          : "";
  for (const s of owners)
    if (result && result.ran && !result.ok)
      readFailures.push({ scope: s, label: opts.label, reasons: result.reasons });
    else if (reason) readUnconfirmed.push({ scope: s, label: opts.label, reason });
  return out;
}
