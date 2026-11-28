// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { limit } from "#core";

import { MAX_HEAVY, PINNED } from "./config.ts";

/** The heavy jobs running. */
export let heavyActive = 0;
/** Whether a performance run has the machine alone. */
export let aloneActive = false;
/**
 * The jobs that wait, first in, first out, so a run that wants the machine alone is not starved.
 */
export const heavyQueue: { alone: boolean; go: () => void }[] = [];
/** Starts the waiting jobs that the machine has room for, in their order. */
export const heavyPump = () => {
  while (heavyQueue.length) {
    const q = heavyQueue[0];
    if (q.alone ? heavyActive === 0 && !aloneActive : !aloneActive && heavyActive < MAX_HEAVY) {
      heavyQueue.shift();
      if (q.alone) aloneActive = true;
      else heavyActive++;
      q.go();
    } else break;
  }
};
/**
 * Runs a job once the machine has room. Heavy jobs share the machine, up to MAX_HEAVY at once or
 * one performance run alone.
 *
 * @param alone - whether the job needs the machine alone
 * @param fn - the job
 * @returns what the job returns
 */
export async function heavyRun<T>(alone: boolean, fn: () => Promise<T>) {
  await new Promise<void>((go) => {
    heavyQueue.push({ alone, go });
    heavyPump();
  });
  try {
    return await fn();
  } finally {
    if (alone) aloneActive = false;
    else heavyActive--;
    heavyPump();
  }
}
/** Runs a heavy job beside the others. */
export const heavy = <T>(fn: () => Promise<T>) => heavyRun(false, fn);
/** Runs a job that needs the machine alone. */
export const alone = <T>(fn: () => Promise<T>) => heavyRun(true, fn);
/** One bench measures at a time; it is a heavy job too, since it builds. */
export const benchSlot = limit(1);
/** Runs a bench, on its own cores when they are pinned, else alone. */
export const benchExec = <T>(fn: () => Promise<T>) =>
  PINNED ? benchSlot(() => heavy(fn)) : alone(fn);
