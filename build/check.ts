// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import fs from "node:fs/promises";

/** The bundled scripts that a Workflow call reads. */
const SCRIPTS = ["workflows/design.js", "workflows/implement.js"];
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

let bad = 0;
for (const file of SCRIPTS) {
  const src = await fs.readFile(file, "utf8");
  const errors = [];
  if (!src.startsWith("export const meta = {"))
    errors.push('does not start with "export const meta = {"');
  const others = src.split("\n").filter((l, i) => i > 0 && /^\s*(import|export)\b/.test(l));
  if (others.length) errors.push(`holds another import or export: ${others[0]}`);
  try {
    new AsyncFunction(
      "args",
      "agent",
      "phase",
      "parallel",
      "log",
      "budget",
      "workflow",
      src.replace(/^export const meta/, "const meta"),
    );
  } catch (e) {
    errors.push(
      `does not parse as a Workflow script: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  for (const e of errors) console.error(`${file} ${e}`);
  bad += errors.length;
}
if (bad) process.exit(1);
console.log(`${SCRIPTS.length} scripts pass`);
