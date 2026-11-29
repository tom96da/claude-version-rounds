// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Plugin } from "rolldown";

/** The license comment that heads every built file. */
export const LICENSE = `/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */`;

/**
 * Takes the license comment out of a chunk. A chunk holds exactly one, the comment of its entry,
 * since no other module starts with one.
 *
 * @param code - the code of the chunk
 * @param name - the file name of the chunk, for the error
 * @returns the code without the comment
 */
export function takeLicense(code: string, name: string) {
  const found = code.match(/^\/\*![\s\S]*?\*\/\n/gm) ?? [];
  if (found.length !== 1)
    throw new Error(`${name} holds ${found.length} license comments, not one`);
  return code.replace(found[0]!, "");
}

/** Puts the license comment of each chunk at its top. */
export function licenseFirst(): Plugin {
  return {
    name: "license-first",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle))
        if (chunk.type === "chunk")
          chunk.code = `${LICENSE}\n${takeLicense(chunk.code, chunk.fileName)}`;
    },
  };
}
