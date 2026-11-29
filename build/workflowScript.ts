// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import fs from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "rolldown";

import { LICENSE, takeLicense } from "./license.ts";

/**
 * Turns the chunk of a round's `main.ts` into a Workflow script: the literal `meta` of the round's
 * `meta.ts` first, then the license comment, then the bundle without its export, then
 * `return await main();`.
 */
export function workflowScript(): Plugin {
  return {
    name: "workflow-script",
    async generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || !chunk.facadeModuleId?.endsWith("/main.ts")) continue;
        const metaFile = path.join(path.dirname(chunk.facadeModuleId), "meta.ts");
        const metaText = await fs.readFile(metaFile, "utf8");
        const at = metaText.indexOf("export const meta = {");
        if (at < 0) throw new Error(`${metaFile} holds no "export const meta = {"`);
        const code = takeLicense(chunk.code, chunk.fileName).replace(/^export \{ main \};\n?/m, "");
        if (!/^export \{ main \};$/m.test(chunk.code))
          throw new Error(`${chunk.fileName} has no "export { main };" to remove`);
        chunk.code = `${metaText.slice(at).trim()}\n${LICENSE}\n${code.trimEnd()}\nreturn await main();\n`;
      }
    },
  };
}
