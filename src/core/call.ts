// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendedText } from "./ledger.ts";
import type { Model } from "./limit.ts";
import type { CheckReadsOutput, ObjectSchema, ReadEntry, WithReads } from "./reads.ts";
import {
  CHECK_READS,
  readCheck,
  readResult,
  readsSchema,
  readsText,
  selfCheckText,
  withReads,
} from "./reads.ts";
import type { RunOptions, WithSchema } from "./run.ts";
import { phaseOf, run } from "./run.ts";
import type { FromSchema } from "./schema.ts";
import { count, field } from "./schema.ts";

/** The options of a call whose reading is checked. */
export interface CallOptions extends RunOptions {
  /** The reading list of the prompt. */
  reads: ReadEntry[];
  /** The design letter or the unit whose record a failed reading check goes to. */
  scope: string;
  /** The scopes whose record a failed reading check goes to, by default the scope. */
  owners?: string[];
}

/** A reply whose reading check failed twice; the reply was used as it was. */
export interface ReadFailure {
  /** The design letter or the unit. */
  scope: string;
  /** The label of the call. */
  label: string;
  /** Why each file failed. */
  reasons: string[];
}

/** The calls whose reply failed the reading check twice. */
export const readFailures: ReadFailure[] = [];

/** The calls whose reading check gave no answer; their replies were used unchecked. */
export const readUnchecked: { scope: string; label: string }[] = [];

/** The `reads` field of a reply. */
export const READS = readsSchema('"start-end" for a file read in part');

/** Where the reading check runs. */
const place = { repo: "", checker: "" };

/**
 * Sets where the reading check runs. Call it before the first agent.
 *
 * @param repo - the repository the runner works in and the checker reads
 * @param checker - the path of check-reads.mjs
 */
export function setReadCheck(repo: string, checker: string) {
  place.repo = repo;
  place.checker = checker;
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
 * Calls one agent and checks the files its reply says it read. The agent runs check-reads.mjs
 * before it starts the task and returns its output as `readCheck`; a runner checks a reply without
 * one. A reply that asks is returned unchecked, and the reply that continues is checked. A failed
 * check gets one "<label> reread" call; a second failure is recorded and the reply is used as it
 * is. A check that gave no answer is recorded, and the reply it was to check is used.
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
  const full = prompt + readsText(reads) + selfCheckText(place.checker, place.repo, reads) + tail;
  const check = async (out: unknown, again: boolean) => {
    const own = field(out, "readCheck") as CheckReadsOutput | undefined;
    if (own && typeof own.ok === "boolean") return readResult({ ...own, errors: own.errors || [] });
    return readCheck({
      label: `readcheck ${opts.label}${again ? " reread" : ""}`,
      phase: phaseOf(opts),
      repo: place.repo,
      checker: place.checker,
      expected: reads,
      reads: readsOf(out),
    });
  };
  const failed = (reasons: string[]) => {
    for (const s of owners) readFailures.push({ scope: s, label: opts.label, reasons });
  };
  const unchecked = () => {
    for (const s of owners) readUnchecked.push({ scope: s, label: opts.label });
  };
  const out = await run(model, full, agentOpts);
  if (out === null) return null;
  if (asking(out)) return out;
  const first = await check(out, false);
  if (!first.ran) unchecked();
  if (first.ok || !first.ran) return out;
  const again = await run(
    model,
    `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now (the part named, for a file read in part), then do the task again and reply with the full schema.${appendedText(out)}`,
    { ...agentOpts, label: `${opts.label} reread` },
  );
  if (again === null) {
    failed(first.reasons);
    return out;
  }
  if (asking(again)) return again;
  const second = await check(again, true);
  if (!second.ran) unchecked();
  else if (!second.ok) failed(second.reasons);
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
