// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Runs the thunks at once in the slots of `parallel()`, and throws the first error once every
 * thunk has ended, as `Promise.all` does for a rejection. `parallel()` alone turns a throw into
 * null, which a thunk that returns null cannot be told from.
 *
 * Every value goes through JSON on its way back, so a thunk returns plain data (no Set or Map).
 *
 * @param thunks - the work of each slot
 * @returns the value of each thunk, in order
 * @throws the error of the first thunk (in order) that threw
 */
export async function fan<T>(thunks: Array<() => Promise<T>>): Promise<T[]> {
  const failed = new Map<number, unknown>();
  const out = await parallel(
    thunks.map((f, i) => async () => {
      try {
        return await f();
      } catch (e) {
        failed.set(i, e);
        return undefined as T;
      }
    }),
  );
  if (failed.size) throw failed.get(Math.min(...failed.keys()));
  return out as T[];
}
