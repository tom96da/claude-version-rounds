// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Plugin } from "rolldown";

/**
 * Moves the first legal comment (`/*! … *\/`) that names an SPDX license to the top of each chunk.
 * Rolldown keeps the comment where its module lands and drops the space before each `*` line, so
 * the comment moves up and the space comes back.
 */
export function licenseFirst(): Plugin {
  return {
    name: "license-first",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const found = [...chunk.code.matchAll(/^\/\*![\s\S]*?\*\/\n/gm)]
          .map((m) => m[0])
          .find((c) => c.includes("SPDX-License-Identifier"));
        if (!found) continue;
        const comment = found.replace(/\n\*/g, "\n *");
        chunk.code = comment + chunk.code.replace(found, "");
      }
    },
  };
}
