// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { runnerPrompt } from "../../src/core/runnerPrompt.ts";
import {
  commandOf,
  isRunnerCall,
  jsonOf,
  nextUse,
  outputOf,
} from "../../src/view/runner/answers.ts";

const command = "node /p/tools/unit-commit.mjs record /w <<'UNIT_JSON'\n{\"a\":1}\nUNIT_JSON";

describe("what the mod reads from a runner", () => {
  test("the command of the prompt that the script writes, whole", () => {
    expect(commandOf(runnerPrompt(command))).toBe(command);
  });

  test("nothing from another prompt, or from one that only quotes the header", () => {
    expect(commandOf("Implement unit A-1.")).toBeUndefined();
    expect(commandOf(`Read this:\n${runnerPrompt(command)}`)).toBeUndefined();
  });

  test("the JSON object on the last line that is one, with errors as a list", () => {
    expect(jsonOf('building\n{"ok":true,"sha":"a"}\n')).toEqual({ ok: true, sha: "a", errors: [] });
    expect(jsonOf('Exit code 1\n{"ok":false,"errors":["no"]}')).toEqual({
      ok: false,
      errors: ["no"],
    });
    expect(jsonOf("command not found")).toBeUndefined();
  });
});

describe("the answer of each step of a runner", () => {
  test("runs the command, then returns what it printed", () => {
    expect(nextUse(0, command, undefined)).toEqual({
      name: "Bash",
      input: { command, timeout: 600000 },
    });
    expect(nextUse(1, command, { text: '{"ok":true}' })).toEqual({
      name: "StructuredOutput",
      input: { ok: true, errors: [] },
    });
  });

  test("says that a command printed no JSON, as the runner is told to", () => {
    expect(nextUse(1, command, { text: "boom" })).toEqual({
      name: "StructuredOutput",
      input: { notRun: true, ok: false, errors: ["boom"] },
    });
  });

  test("leaves every other step to the model", () => {
    // no output was seen, or the reply was refused and the agent is asked again
    expect(nextUse(1, command, undefined)).toBeUndefined();
    expect(nextUse(2, command, { text: '{"ok":true}' })).toBeUndefined();
  });
});

describe("what a command printed, from the result of the Bash tool", () => {
  test("its text, or the file that holds all of an output too long for the result", () => {
    expect(outputOf({ text: "a", result: { stdout: "a" } })).toEqual({ text: "a" });
    const long = { text: "<persisted-output>\n...", result: { persistedOutputPath: "/s/out.txt" } };
    expect(outputOf(long)).toEqual({ file: "/s/out.txt" });
    expect(outputOf({ text: 'Exit code 1\n{"ok":false}' })).toEqual({
      text: 'Exit code 1\n{"ok":false}',
    });
  });

  test("nothing when a part is cut off and no file holds it, so the model goes on", () => {
    expect(outputOf({ text: "<persisted-output>\nOutput too large" })).toBeUndefined();
    expect(outputOf({ text: "a\n... [1234 lines truncated] ...\nb" })).toBeUndefined();
    expect(outputOf({})).toBeUndefined();
  });

  test("the text of a command that exited with a failure, since its JSON is the answer", () => {
    const failed = 'Exit code 1\n{"ok":false,"note":"why"}';
    expect(outputOf({ text: failed, isError: true })).toEqual({ text: failed });
  });

  test("nothing when the call was refused, whose text is the refusal and no output", () => {
    const refusal = "The server-side auto mode classifier gave no verdict for Bash";
    expect(outputOf({ text: refusal, isError: true })).toBeUndefined();
    expect(outputOf({ deny: refusal } as never)).toBeUndefined();
  });
});

describe("the call that auto mode may let through for a runner", () => {
  test("only the command of its prompt, as it is", () => {
    expect(isRunnerCall(command, { command, timeout: 600000 })).toBe(true);
    expect(isRunnerCall(command, { command: `${command}; rm -rf /` })).toBe(false);
    expect(isRunnerCall(command, { command: "ls" })).toBe(false);
    expect(isRunnerCall(command, undefined)).toBe(false);
  });

  test("none for an agent that is no runner", () => {
    expect(isRunnerCall(undefined, { command })).toBe(false);
  });
});
