// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { UserConfig } from "tsdown";
import { defineConfig } from "tsdown";

import { licenseFirst } from "./build/license.ts";
import { workflowScript } from "./build/workflowScript.ts";

/** One build per round, so the modules both rounds import go into each script. */
const round = (name: string): UserConfig => ({
  entry: { [name]: `src/${name}/main.ts` },
  outDir: "plugin/workflows",
  clean: [`plugin/workflows/${name}.js`],
  format: "esm",
  platform: "neutral",
  dts: false,
  minify: false,
  outExtensions: () => ({ js: ".js" }),
  outputOptions: { comments: { legal: true, annotation: false, jsdoc: false } },
  plugins: [licenseFirst(), workflowScript()],
});

export default defineConfig([
  round("design"),
  round("implement"),
  // The mod of the round view: one module that the engine reads, beside its hooks.json.
  {
    entry: { register: "src/view/register.tsx" },
    outDir: "plugin/hooks",
    clean: ["plugin/hooks/register.js"],
    format: "esm",
    platform: "neutral",
    dts: false,
    minify: false,
    deps: { neverBundle: ["claude-code"] },
    outExtensions: () => ({ js: ".js" }),
    inputOptions: { transform: { jsx: { runtime: "classic", pragma: "h" } } },
    outputOptions: { comments: { legal: true, annotation: false, jsdoc: false } },
    plugins: [licenseFirst()],
    // the contract of the state of the mod, which plugin.json names
    copy: [{ from: "src/view/types/index.d.ts", to: "plugin/types" }],
  },
  // The tools that agents run with `node`, one script each.
  {
    entry: "src/tools/*.ts",
    outDir: "plugin/tools",
    clean: ["plugin/tools/*.mjs"],
    format: "esm",
    platform: "node",
    dts: false,
    minify: false,
    outExtensions: () => ({ js: ".mjs" }),
    outputOptions: { comments: { legal: true, annotation: false, jsdoc: false } },
    plugins: [licenseFirst()],
  },
]);
