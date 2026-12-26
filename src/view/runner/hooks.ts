/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Answers the runners of the workflows: an agent whose whole work is one command. The mod runs
 * the command and returns its JSON, so no model request is sent and nothing is copied by a model.
 * Any step that the mod has no answer for goes to the model, which reads the same prompt.
 */

import type { On } from "claude-code";

import { tryOpen } from "../panel/auto";
import { commandOf, isRunnerCall, nextUse, outputOf } from "./answers";

type Runner = { command: string; output?: { text: string } };

const runners = new Map<string, Runner>();

/** `VERSION_ROUNDS_RUNNER=model` leaves every runner to its model. */
export function registerRunners(on: On) {
  on("agent.spawn", async ($, e, next) => {
    const command = e.workflow ? commandOf(e.prompt) : undefined;
    const isOff = command !== undefined && (await $.env.get("VERSION_ROUNDS_RUNNER")) === "model";
    const spawned = await next(e);
    const agentId = (spawned as { agentId?: string }).agentId;
    if (command !== undefined && !isOff && agentId) runners.set(agentId, { command });

    // each agent of a workflow is a chance to find the round: its first files come a little late
    if (e.workflow) await tryOpen($);

    return spawned;
  });

  // the call of a runner that the mod makes is the one that its prompt names; auto mode's classifier
  // gives no verdict for a call that no model request produced
  on("tool.judge", { tool: "Bash" }, async (_, e, next) => {
    const runner = e.agentId ? runners.get(e.agentId) : undefined;
    if (isRunnerCall(runner?.command, e.input))
      return { decision: "allow" as const, reason: "the command of the runner prompt" };

    return await next(e);
  });

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const ran = await next(e);
    const runner = e.agentId ? runners.get(e.agentId) : undefined;
    if (runner && e.command === runner.command) {
      const output = outputOf(ran as { text?: unknown; result?: unknown });
      if (output && "file" in output)
        // a file over the limit of one read is left to the model
        runner.output = await $.fs.read(output.file).then(
          (text) => ({ text }),
          () => undefined,
        );
      else runner.output = output;
    }

    return ran;
  });

  on("turn.step", async function* (_, e, next) {
    const runner = e.agentId ? runners.get(e.agentId) : undefined;
    const use = runner && nextUse(e.index, runner.command, runner.output);
    if (!use) return yield* next(e);
    yield { kind: "tool", index: 0, id: `toolu_runner_${e.agentId}_${e.index}`, name: use.name };
    yield { kind: "input", index: 0, json: JSON.stringify(use.input) };
    yield { kind: "stop", stopReason: "tool_use", usage: null };

    return {
      turnId: e.turnId,
      index: e.index,
      answer: "",
      toolUses: [use],
      stopReason: "tool_use",
      usage: null,
    };
  });
}
