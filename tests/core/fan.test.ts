// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { beforeAll, expect, test } from "bun:test";

import { fan } from "../../src/core/fan.ts";

// the parallel() of Workflow: a thunk that throws gives null, and every value goes through JSON
beforeAll(() => {
  (globalThis as { parallel?: unknown }).parallel = (thunks: Array<() => Promise<unknown>>) =>
    Promise.all(thunks.map((f) => f().catch(() => null)));
});

test("fan returns the value of each thunk in order", async () => {
  expect(await fan([async () => 1, async () => "b", async () => null])).toEqual([1, "b", null]);
});

test("fan lets every thunk end and then throws the error of the first one that threw", async () => {
  const ended: string[] = [];
  const work = (name: string, fail?: string) => async () => {
    await Promise.resolve();
    ended.push(name);
    if (fail) throw new Error(fail);
  };
  const run = fan([work("a", "first"), work("b"), work("c", "second")]);
  await expect(run).rejects.toThrow("first");
  expect(ended.sort()).toEqual(["a", "b", "c"]);
});
