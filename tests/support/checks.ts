// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect } from "bun:test";

import { callNonce } from "../../src/core/token.ts";
import type { Call, Runtime } from "./runtime.ts";
import { readCheckInput, tokenOf } from "./runtime.ts";

/**
 * Asserts that a check found nothing; a failure names the check and every place it found.
 *
 * @param name - the name of the check
 * @param bad - the places that break it
 */
export function expectNone(name: string, bad: string[]): void {
  expect({ [name]: bad }).toEqual({ [name]: [] });
}

/**
 * Whether the script cannot confirm the reading of a reply, which holds no failed check and not the
 * token of its prompt.
 *
 * @param c - the call
 * @returns true when the reading is unconfirmed
 */
export const unconfirmed = (c: Call): boolean =>
  c.reply?.readCheck?.ok !== false && c.reply?.readCheck?.token !== tokenOf(c.prompt);

/**
 * The calls whose reading check does not take the nonce of the run and of their label.
 *
 * @param calls - the calls of the run
 * @param runNonce - the nonce of the run
 * @returns the labels of those calls
 */
export const wrongNonces = (calls: Call[], runNonce: string): string[] =>
  calls
    .filter((c) => {
      const input = readCheckInput(c.prompt);
      return input && input.nonce !== callNonce(runNonce, c.label.replace(/ retry$/, ""));
    })
    .map((c) => c.label);

/**
 * The titles of meta.phases of a bundle.
 *
 * @param src - the bundled script
 * @returns the titles in their order
 */
export const declaredPhases = (src: string): string[] =>
  [...src.matchAll(/\{ title: "([^"]+)" \}/g)].map((m) => m[1] ?? "");

/**
 * The most calls of a kind that ran at once.
 *
 * @param calls - the calls of the run
 * @param kind - picks the calls of the kind
 * @returns the highest count
 */
export function mostAtOnce(calls: Call[], kind: (c: Call) => boolean): number {
  const ticks = calls
    .filter(kind)
    .flatMap((c) => [
      { at: c.start, d: 1 },
      { at: c.end, d: -1 },
    ])
    .sort((a, b) => a.at - b.at);
  let n = 0;
  let most = 0;
  for (const t of ticks) most = Math.max(most, (n += t.d));
  return most;
}

/**
 * A call that gives no answer is run once more as "<label> retry", and a retry is not run again.
 *
 * @param calls - the calls of the run
 * @returns the labels whose retries do not match their failures
 */
export function nullsRetriedOnce(calls: Call[]): string[] {
  const bad: string[] = [];
  const failed = calls.filter((c) => c.reply === null && !c.threw && !c.label.endsWith(" retry"));
  for (const l of new Set(failed.map((c) => c.label))) {
    const nulls = failed.filter((c) => c.label === l).length;
    const retries = calls.filter((c) => c.label === `${l} retry`).length;
    if (retries !== nulls) bad.push(`${l}: ${retries} retries for ${nulls} failures`);
  }
  for (const c of calls.filter((k) => k.label.endsWith(" retry retry"))) bad.push(c.label);
  return bad;
}

/**
 * Every label of the run had a rule, and no parallel branch threw.
 *
 * @param rt - the runtime of the run
 */
export function expectRuntimeClean(rt: Runtime): void {
  expectNone("everyLabelMocked", rt.unmocked);
  expectNone("noBranchThrew", rt.thunkErrors);
}
