// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { defineConfig } from "oxlint";

export default defineConfig({
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "node", "jsdoc"],
  ignorePatterns: [
    "rounds/**",
    "plugin/workflows/**",
    "plugin/hooks/register.js",
    "plugin/tools/*.mjs",
  ],
  rules: {
    "import/consistent-type-specifier-style": "error",
    "import/no-cycle": "error",
    "import/no-duplicates": "error",
    "jsdoc/require-param": ["error", { ignoreWhenAllParamsMissing: true }],
    "jsdoc/require-param-description": "error",
  },
  options: {
    typeAware: true,
  },
});
