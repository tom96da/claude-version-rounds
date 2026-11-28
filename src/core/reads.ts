// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runTool, stdin, toolSchema } from "./runner.ts";
import type { FromSchema } from "./schema.ts";

/** A file of a reading list, with the line range to read when only a part is named. */
export interface ReadEntry {
  /** The path of the file. */
  file: string;
  /** The range `start-end` of the lines to read. */
  part?: string;
}

/** A JSON Schema of an object, as the agent replies take it. */
export interface ObjectSchema {
  /** The type `object`. */
  type: string;
  /** The schema of each field. */
  properties: Record<string, unknown>;
  /** The fields the reply must hold. */
  required: readonly string[];
}

/** A reply schema with a required `reads` field. */
export type WithReads<S extends ObjectSchema, R> = Omit<S, "properties" | "required"> & {
  properties: S["properties"] & { reads: R };
  required: readonly [...S["required"], "reads"];
};

/** What the runner of a reading check is told and how its reply is read. */
export interface ReadCheckOptions {
  /** The label of the runner call. */
  label: string;
  /** The phase of the checked call, which the runner keeps. */
  phase: string | undefined;
  /** The repository the runner works in and the checker reads. */
  repo: string;
  /** The path of check-reads.mjs. */
  checker: string;
  /** The files the prompt named. */
  expected: ReadEntry[];
  /** The `reads` field of the reply. */
  reads: unknown[] | undefined;
}

/** The result of a reading check. */
export interface ReadResult {
  /** Whether the checker gave an answer. */
  ran: boolean;
  /** Whether every file named was read. */
  ok: boolean;
  /** Why each file failed, as `<file>: <reason>`. */
  reasons: string[];
}

/** What check-reads.mjs prints. */
export type CheckReadsOutput = FromSchema<typeof CHECK_READS>;

/**
 * Builds the schema of the `reads` field of a reply.
 *
 * @param partDescription - the description of the `part` field
 * @returns the schema of the list of files read
 */
export function readsSchema(partDescription: string) {
  return {
    type: "array",
    items: {
      type: "object",
      properties: {
        file: { type: "string" },
        part: { type: "string", description: partDescription },
        linesRead: { type: "number" },
        totalLines: { type: "number" },
        quote: {
          type: "string",
          description: "one line from the second half of the file (or of the part)",
        },
      },
      required: ["file", "linesRead", "totalLines", "quote"],
    },
  } as const;
}

/**
 * Adds a required `reads` field to a reply schema.
 *
 * @param schema - the reply schema
 * @param reads - the schema of the `reads` field
 * @returns the schema with the field
 */
export function withReads<S extends ObjectSchema, R>(schema: S, reads: R): WithReads<S, R> {
  const { properties: _p, required: _r, ...rest } = schema;
  const properties: S["properties"] = schema.properties;
  const required: S["required"] = schema.required;
  return { ...rest, properties: { ...properties, reads }, required: append(required, "reads") };
}

/**
 * A tuple with one more item at its end.
 *
 * @param t - the tuple
 * @param x - the item
 * @returns the tuple with the item at its end
 */
function append<T extends readonly unknown[], X>(t: T, x: X): [...T, X] {
  return [...t, x];
}

/**
 * The prompt text that asks for the `reads` field.
 *
 * @param entries - the reading list of the prompt
 * @returns the text, starting with a line break
 */
export function readsText(entries: ReadEntry[]) {
  return `\nIn "reads", list every file you read, each with linesRead, totalLines and a quote of one line from the second half of the file (for a file read in part, give "part" as "start-end" and quote from the second half of that part). It holds at least the reading list of this prompt: ${entries.map((f) => (f.part ? `${f.file} lines ${f.part}` : f.file)).join(", ")}. A script checks the counts and the quote against the files.`;
}

/** The JSON check-reads.mjs prints. */
export const CHECK_READS = toolSchema({
  items: {
    type: "array",
    items: {
      type: "object",
      properties: {
        file: { type: "string" },
        ok: { type: "boolean" },
        reason: { type: "string" },
        unread: { type: "string" },
      },
      required: ["file", "ok"],
    },
  },
});

/**
 * The result of a reading check from the output of check-reads.mjs.
 *
 * @param v - the output
 * @returns the result
 */
export function readResult(v: CheckReadsOutput): ReadResult {
  if (v.notRun) return { ran: false, ok: false, reasons: v.errors };
  return {
    ran: true,
    ok: v.ok,
    reasons: [
      ...v.errors,
      ...(v.items || []).filter((x) => !x.ok).map((x) => `${x.file}: ${x.reason}`),
    ],
  };
}

/**
 * The text that has the agent check its own reading before it starts the task.
 *
 * @param checker - the path of check-reads.mjs
 * @param repo - the repository the checker reads
 * @param expected - the reading list of the prompt
 * @returns the text, starting with a line break
 */
export function selfCheckText(checker: string, repo: string, expected: ReadEntry[]) {
  return `
Before you start the task, read the listed files and check your reading: run this command with your "reads" in place of READS. When it names lines not read, read them, correct "reads" and run it again until it passes. Only then start the task, and return the last JSON it printed, unchanged, as "readCheck".
node ${checker} ${repo} <<'READS_JSON'
{"expected": ${JSON.stringify(expected)}, "reads": READS}
READS_JSON`;
}

/**
 * Has a runner check the `reads` field of a reply with check-reads.mjs. A check whose runner gave
 * no answer after its retry, or whose checker printed no JSON, did not run, and it fails.
 *
 * @param check - the call and the files to check
 * @returns the result of the check
 */
export async function readCheck(check: ReadCheckOptions): Promise<ReadResult> {
  const input = { expected: check.expected, reads: check.reads || [] };
  const v = await runTool(
    check.label,
    `node ${check.checker} ${check.repo}${stdin("READS_JSON", input)}`,
    CHECK_READS,
    check.phase,
  );
  if (v === null) return { ran: false, ok: false, reasons: ["the reading check gave no answer"] };
  return readResult(v);
}
