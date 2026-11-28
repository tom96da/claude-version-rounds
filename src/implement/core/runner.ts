// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { oneFile } from "../../core/limit.ts";
import { DIR, REPO, SC } from "../config.ts";
import { fbOf } from "../reading.ts";
import { run } from "../run.ts";
import { GIT_SCHEMA } from "../schemas.ts";
import { report } from "../state.ts";

/**
 * A runner copies FEEDBACK.md to <outDir>/feedback/<key>.md at the start of a unit, a PR stage or
 * the whole review: the agents of it read that copy, so their reading check holds while the owner
 * writes, and a running unit keeps what it read.
 */
export const copyFeedback = async (key, phase) => {
  const r = await oneFile(() =>
    run(
      "haiku",
      `Work in ${REPO}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${DIR}/feedback && cp ${DIR}/FEEDBACK.md ${fbOf(key)}`,
      { label: `feedback ${key}`, phase, schema: GIT_SCHEMA },
    ),
  );
  if (!r || !r.ok)
    report.unresolved.push({
      stage: key,
      id: "(feedback)",
      content: "",
      reason: `the feedback copy ${fbOf(key)} was not made: ${r ? r.note : "no answer"}`,
    });
};
/**
 * The agent only runs unit-commit.mjs and returns its output; the script reads the JSON (as with
 * verify-basis.mjs).
 */
export const unitCommit = async (label, phase, cmd, input, tool = "unit-commit.mjs") => {
  const r = await run(
    "haiku",
    `Work in ${REPO}. Run this command exactly as written, run no other command and edit nothing, and return its output (one JSON line), unchanged, as "note" with ok true:
node ${tool.startsWith("/") ? tool : `${SC}/${tool}`} ${cmd} <<'UNIT_JSON'
${JSON.stringify(input)}
UNIT_JSON`,
    { label, phase, schema: GIT_SCHEMA },
  );
  try {
    const v = JSON.parse(String(r.note).trim().split("\n").pop());
    return { ...v, errors: v.errors || [] };
  } catch {
    return { ok: false, errors: [`${tool} gave no JSON: ${r ? r.note : "no answer"}`] };
  }
};
