// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { Runtime } from "../support/runtime.ts";

const ROOT = path.resolve(import.meta.dir, "../..");

describe("a round that does not get its input object from the skill", () => {
  for (const round of ["implement", "design"] as const)
    for (const [what, args] of [
      ["a string", "v0.0.37"],
      ["no args", undefined],
      ["an array", []],
    ] as const)
      test(`${round} stops at once for ${what} and names the skill`, async () => {
        const src = await readFile(path.join(ROOT, `plugin/workflows/${round}.js`), "utf8");
        const rt = new Runtime({ rules: [] });
        const { out, error } = await rt.run(src, args);
        expect(out).toBeNull();
        expect(error?.message).toContain(`/version-rounds:${round} <version>`);
        expect(rt.calls).toEqual([]);
      });
});
