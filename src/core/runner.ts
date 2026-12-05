// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { run } from "./run.ts";
import { STRS } from "./schema.ts";
import type { FromSchema } from "./schema.ts";

/** The schema of the JSON a tool prints, with the fields every tool prints. */
export interface ToolSchema {
  /** The type `object`. */
  type: "object";
  /** The schema of each field. */
  properties: typeof TOOL_FIELDS;
  /** The fields every tool prints. */
  required: readonly ["ok", "errors"];
}

/** The fields every tool prints, and the mark of a command that printed no JSON. */
const TOOL_FIELDS = {
  ok: { type: "boolean" },
  errors: { type: "array", items: { type: "string" } },
  notRun: { type: "boolean", description: "true when the command printed no JSON object" },
} as const;

/**
 * Builds the schema of the JSON a tool prints.
 *
 * @param properties - the fields the tool prints besides `ok` and `errors`, each one optional
 * @returns the schema, with `ok` and `errors` required
 */
export function toolSchema<const P extends object>(properties: P) {
  return {
    type: "object",
    properties: { ...TOOL_FIELDS, ...properties },
    required: ["ok", "errors"],
  } as const;
}

/** The JSON check-units.mjs prints. */
export const UNITS_TOOL_SCHEMA = toolSchema({
  warnings: STRS,
  criticalPath: STRS,
  widths: { type: "array", items: { type: "integer" } },
});

/**
 * The input of a command on its stdin, as a quoted here-document.
 *
 * @param tag - the word that ends the here-document
 * @param input - the value, written as one JSON line
 * @returns the text that follows the command
 */
export function stdin(tag: string, input: unknown) {
  return ` <<'${tag}'\n${JSON.stringify(input)}\n${tag}`;
}

/**
 * Has a Haiku runner run one command that prints a JSON object as its last line, and returns that
 * object in the form of the schema. A command that prints no JSON comes back with `notRun` true,
 * `ok` false and its output in `errors`.
 *
 * @param label - the display label of the call
 * @param command - the shell command, with absolute paths
 * @param schema - the schema of the JSON the tool prints
 * @param phase - the phase of the caller
 * @returns the JSON of the tool, or null when the runner gave no answer
 */
export function runTool<const S extends ToolSchema>(
  label: string,
  command: string,
  schema: S,
  phase?: string,
): Promise<FromSchema<S> | null> {
  return run(
    "haiku",
    `Run this command exactly as written, run no other command and edit nothing else. Its last line of output is one JSON object: reply with that object, its fields unchanged, and with errors as [] when the object has none. When the command prints no JSON object, reply with notRun true, ok false and its output in errors.
${command}`,
    { label, role: "runner", phase, schema },
  );
}
