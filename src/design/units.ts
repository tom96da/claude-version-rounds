// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { UNITS_TOOL_SCHEMA, runTool } from "#core";

import { call } from "./asks.ts";
import {
  DIR,
  FLOW,
  GOAL,
  PLAN_LIMITS,
  REPO,
  TOOLS,
  U,
  UNITS_JSON,
  UNITS_RULES,
  chapterText,
} from "./config.ts";
import { unrouted } from "./fix.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { WRITE_SCHEMA } from "./schemas.ts";
import { absorb, fail, live, newState, states } from "./state.ts";

/** The start of every prompt of the units writer. */
export const UNITS_HEAD = `Work in ${REPO}. You are the units writer of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/units-writer.md whole, then the project rules of your role: ${UNITS_RULES.join(", ")}.
${args.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
The implementation round is expected to run about ${PLAN_LIMITS[0]} agents at once, ${PLAN_LIMITS[1]} of them running code. This is a hint for the size of the useful parallelism, not a target: plan the parallelism that the dependencies allow, whatever these numbers are.`;
/**
 * The reading list of the units writer, with the files of the call.
 *
 * @param files - the files of the call
 * @returns the reading list
 */
export function unitsReads(...files: string[]) {
  return [
    `${FLOW}/roles/common.md`,
    `${FLOW}/roles/units-writer.md`,
    ...UNITS_RULES,
    GOAL,
    ...files,
  ].map((file) => ({ file }));
}
/**
 * The shape of units.json for the units writer. What the units writer decides is in
 * roles/units-writer.md and its project rules.
 */
export const UNITS_JSON_SPEC = `${UNITS_JSON} is the copy of the units file for the script of the implementation round. It holds exactly the units of ${DIR}/${args.units.file} and is changed together with it. Its shape:
{ "version": "<version>", "sharedFiles": ["paths that two units that can run at the same time edit"],
  "prs": [ { "id": "PR1", "branch": "feature/<what>", "units": ["A-1", "A-2"], "overLimit": "the reason (only for a PR over the limit)" } ],
  "units": [ { "id": "A-1", "design": "${DIR}/A-x.md", "section": "4", "model": "sonnet" or "haiku", "lane": "WA", "branch": "<name> (optional: a fork branch inside the lane)", "needs": ["ids whose code this unit needs"], "after": ["ids that should finish first without a code need (optional)"], "kind": "commit" or "measure" or "task", "title": "the commit title", "files": ["every path the unit touches"], "checks": ["commands that belong to the unit alone"], "measureRequests": ["ids answered before the unit starts"] } ] }
"design" is the path of the design file and "section" the section number to read, never the text of the design. Units of one lane run in the order of the list. The units of one "branch" name in a lane form a chain beside the lane; the first unit whose "needs" names a unit of the branch is the join. The check is: node ${TOOLS}/check-units.mjs ${UNITS_JSON} (it prints {ok, errors, warnings}).`;
/** The files of the written designs, the units excluded. */
export function designFiles() {
  return live()
    .filter((s) => s.letter !== U)
    .map((s) => `${DIR}/${s.file}`);
}
export function unitsPrompt(d: DesignSpec, unrouted: unknown[]) {
  return `${UNITS_HEAD}
You write ${DIR}/${d.file} (letter ${d.letter}): ${d.scope}. The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} The design files of the round: ${designFiles().join(", ")}. The units file of the previous version is the model of the layout.
${UNITS_JSON_SPEC}
${unrouted.length ? `The reviews before you named the units in these findings; take them into account: ${JSON.stringify(unrouted)}` : ""}
Create only ${DIR}/${d.file} and ${UNITS_JSON}.
Final reply: the schema (measurement requests 0).`;
}

/** Whether the units writer has run. */
export let unitsTried = false;
/**
 * U is written once every other design has had its Fable round and its fixes; then U's lane runs
 * its own rounds.
 */
export async function writeUnits() {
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
    unitsCheck = await runTool(
      `check units.json ${i}`,
      `node ${TOOLS}/check-units.mjs ${UNITS_JSON} ${REPO}`,
      UNITS_TOOL_SCHEMA,
      "Units",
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
      },
    );
  }
  if (unitsCheck && (unitsCheck.warnings || []).filter((w) => SHARED_WARNING.test(w)).length > 10) {
    const byFile = new Map();
    for (const w of unitsCheck.warnings || []) {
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
