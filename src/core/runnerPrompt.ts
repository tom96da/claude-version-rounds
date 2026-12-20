// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * The prompt of a runner. The script writes it, and the mod of the plugin reads the command from
 * it to run it without a model; where the mod does not run, a Haiku agent follows it.
 */

/** The first line of the prompt of a runner. */
export const RUNNER_HEADER = "[version-rounds runner]";
/** The line after which the command of a runner stands. */
export const RUNNER_COMMAND = "COMMAND:";

/**
 * The prompt that has one command run and its JSON returned.
 *
 * @param command - the shell command, with absolute paths
 * @returns the prompt
 */
export function runnerPrompt(command: string) {
  return `${RUNNER_HEADER}
Run this command exactly as written with a Bash timeout of 600000 ms, run no other command and edit nothing else. Its last line of output is one JSON object: reply with that object, its fields unchanged, and with errors as [] when the object has none. When the command prints no JSON object, reply with notRun true, ok false and its output in errors.
${RUNNER_COMMAND}
${command}`;
}
