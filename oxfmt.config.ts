// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { defineConfig } from "oxfmt";

export default defineConfig({
  ignorePatterns: [
    "**.md",
    "rounds/**",
    "plugin/workflows/**",
    "plugin/hooks/register.js",
    "plugin/tools/*.mjs",
    "src/*/meta.ts",
  ],
  sortImports: { order: "asc", ignoreCase: true },
});
