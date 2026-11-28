// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { MAX_HEAVY, PINNED } from "./config.ts";
import { limit } from "../core/limit.ts";

/**
 * Heavy jobs share the machine: up to MAX_HEAVY at once, or one performance run alone. The queue is
 * first in, first out, so a run that wants the machine alone is not starved.
 */
export let heavyActive = 0;
export let aloneActive = false;
export const heavyQueue = [];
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
export const heavyRun = async (alone, fn) => {
  await new Promise((go) => {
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
};
export const heavy = (fn) => heavyRun(false, fn);
export const alone = (fn) => heavyRun(true, fn);
/** One bench measures at a time; it is a heavy job too, since it builds */
export const benchSlot = limit(1);
export const benchExec = (fn) => (PINNED ? benchSlot(() => heavy(fn)) : alone(fn));
