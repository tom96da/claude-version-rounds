// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { once } from "../core/run.ts";
import { call } from "./asks.ts";
import { DIR, GOAL, REPO, U, chapterText } from "./config.ts";
import { unrouted } from "./fix.ts";
import { args } from "./input.ts";
import {
  UNITS_HEAD,
  UNITS_JSON,
  UNITS_JSON_SPEC,
  designFiles,
  unitsPrompt,
  unitsReads,
} from "./prompts.ts";
import { UNITS_CHECK_SCHEMA, WRITE_SCHEMA } from "./schemas.ts";
import { absorb, fail, newState, states } from "./state.ts";

/** Whether the units writer has run. */
export let unitsTried = false;
/**
 * U is written once every other design has had its Fable round and its fixes; U's round 1 is the
 * next tick.
 */
export async function writeUnits(tick: number) {
  phase("Units");
  const unitsState = newState(args.units);
  const forU = unrouted.filter((f) => f.design === U);
  const w = await call(args.units.model, unitsPrompt(args.units, forU), {
    label: `write ${U}`,
    role: "units-writer",
    schema: WRITE_SCHEMA,
    letter: U,
    reads: unitsReads(...designFiles()),
    asks: true,
  });
  if (!w) fail(unitsState, `write ${U}`);
  else {
    absorb(unitsState, w);
    unitsState.written = true;
    unitsState.born = tick + 1;
    for (const f of forU) unrouted.splice(unrouted.indexOf(f), 1);
  }
  states.push(unitsState);
  unitsTried = true;
}

/**
 * The table of the implementation round is checked by a command, and an error goes back to the
 * units writer, at most 3 runs.
 */
export async function checkUnits() {
  let unitsCheck = null;
  for (let i = 1; i <= 3; i++) {
    phase("Units");
    unitsCheck = await once(
      "haiku",
      `Work in ${REPO}. Run \`node ${REPO}/${args.toolsDir}/check-units.mjs ${UNITS_JSON}\`, edit nothing, and return the JSON that it prints as it is (ok, errors, warnings). When the command cannot run, return ok false and the error text in errors.`,
      {
        label: `check units.json ${i}`,
        role: "runner",
        phase: "Units",
        schema: UNITS_CHECK_SCHEMA,
      },
    );
    if (!unitsCheck || unitsCheck.ok || i === 3) break;
    await call(
      args.units.model,
      `${UNITS_HEAD}
You fix ${UNITS_JSON} and, where the cause is there, ${DIR}/${args.units.file}. The goal of the round is in ${GOAL}: read it whole.${chapterText(U)} The check of the table printed these errors:
${unitsCheck.errors.map((e) => "- " + e).join("\n")}
${UNITS_JSON_SPEC}
Edit only those two files. Keep them equal. Final reply: the schema.`,
      {
        label: `fix units.json ${i}`,
        role: "units-writer",
        schema: WRITE_SCHEMA,
        letter: U,
        reads: unitsReads(UNITS_JSON, `${DIR}/${args.units.file}`),
        asks: true,
        retry: false,
      },
    );
  }
  if (unitsCheck && (unitsCheck.warnings || []).filter((w) => SHARED_WARNING.test(w)).length > 10) {
    const byFile = new Map();
    for (const w of unitsCheck.warnings) {
      const m = SHARED_WARNING.exec(w);
      if (!m) continue;
      const e = byFile.get(m[3]) || { file: m[3], count: 0, units: [] };
      e.count++;
      for (const id of [m[1], m[2]]) if (!e.units.includes(id)) e.units.push(id);
      byFile.set(m[3], e);
    }
    unitsCheck = { ...unitsCheck, warningsByFile: [...byFile.values()] };
  }
  return unitsCheck;
}
/** More than 10 shared-file warnings are grouped by file; "warnings" stays as it was. */
export const SHARED_WARNING = /^(\S+) and (\S+) both touch the shared file (.+)$/;
