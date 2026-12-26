/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** What the mod answers in place of the model of a runner. */

import { RUNNER_COMMAND, RUNNER_HEADER } from "../../core/runnerPrompt";

/** The longest a command may run, the limit of the Bash tool. */
const TIMEOUT_MS = 600_000;

/** A tool call that a step of the runner asks for. */
export type Use = { name: string; input: Record<string, unknown> };

/**
 * Reads the command of a runner from its prompt.
 *
 * @param prompt - the prompt of an agent
 * @returns the command, or undefined for any other agent
 */
export function commandOf(prompt: string) {
  if (!prompt.startsWith(`${RUNNER_HEADER}\n`)) return undefined;
  const mark = `\n${RUNNER_COMMAND}\n`;
  const at = prompt.indexOf(mark);

  return at < 0 ? undefined : prompt.slice(at + mark.length);
}

/**
 * What a command printed, from the result of the Bash tool. A long output is cut in the result and
 * saved whole in a file.
 *
 * @param ran - the result of the tool call
 * @returns the text, or the file that holds it, or undefined when a part is cut off for good or the call was refused
 */
export function outputOf(ran: {
  text?: unknown;
  result?: unknown;
  isError?: unknown;
  deny?: unknown;
}): { text: string } | { file: string } | undefined {
  // a refused call has the refusal for its text: the model, which sees it, may ask again; a command
  // that exited with a failure has its output after the exit code, and that output is the answer
  if (ran.deny || (ran.isError && !/^Exit code \d+/.test(String(ran.text)))) return undefined;
  const file = (ran.result as { persistedOutputPath?: string } | undefined)?.persistedOutputPath;
  if (file) return { file };
  const { text } = ran;
  if (typeof text !== "string") return undefined;

  return /^<persisted-output>|\[\d+ (lines|characters) truncated\]/m.test(text)
    ? undefined
    : { text };
}

/**
 * Whether a Bash call is the command that a runner prompt names, whole and as it is.
 *
 * @param runnerCommand - the command of the prompt of the agent, or undefined for any other agent
 * @param input - the input of the Bash call
 */
export function isRunnerCall(runnerCommand: string | undefined, input: unknown) {
  const { command } = (input ?? {}) as { command?: unknown };

  return runnerCommand !== undefined && command === runnerCommand;
}

/** The JSON object of the last line that is one, with errors as a list. */
export function jsonOf(output: string): Record<string, unknown> | undefined {
  for (const line of output.split("\n").reverse()) {
    if (!line.startsWith("{")) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;

      return { ...value, errors: value["errors"] ?? [] };
    } catch {
      // not the line of the JSON
    }
  }

  return undefined;
}

/**
 * What a step of the runner does: the first runs the command, the second returns what it printed.
 *
 * @param step - the place of the model request in the turn of the agent
 * @param command - the command of the runner
 * @param output - what the command printed, once it ran
 * @returns the tool call, or undefined to leave the step to the model
 */
export function nextUse(step: number, command: string, output: { text: string } | undefined) {
  if (step === 0) return { name: "Bash", input: { command, timeout: TIMEOUT_MS } };
  if (step !== 1 || !output) return undefined;
  const input = jsonOf(output.text) ?? { notRun: true, ok: false, errors: [output.text] };

  return { name: "StructuredOutput", input };
}
