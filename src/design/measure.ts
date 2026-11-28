// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { call } from "./asks.ts";
import { DIR, FIXER_RULES, FLOW, GOAL, MEASURE_LOOP_MAX, SKIP_MEASURE, U } from "./config.ts";
import { decideFor } from "./decide.ts";
import { applyMeasurePrompt, measurePrompt, measurerHead, measurerReads } from "./prompts.ts";
import { READS } from "./reading.ts";
import { APPLY_MEASURE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import type { DesignState } from "./state.ts";
import { absorb, fail, handout, unmeasurable } from "./state.ts";

/** The claims the whole reviews could not measure. */
export const wholeUnmeasured: string[] = [];
/** The requests already queued as unmeasurable, as `<letter>:<id>`. */
export const seenUnmeasurable = new Set<string>();
/** The count of measurement passes of each design. */
export const gateSeq: Record<string, number> = {};
/**
 * Measurement is a gate. A design is measured until a pass answers nothing new; an answered pass is
 * applied by a fixer, which may add requests. A request that cannot be measured here (it needs
 * another environment, or it could not run) becomes a question of kind "unmeasurable" for the
 * decision agent.
 *
 * @param st - the design
 * @returns true when something was answered or queued
 */
export async function measureOne(st: DesignState) {
  if (SKIP_MEASURE || st.letter === U || !st.dirty) return false;
  let progress = false;
  for (let pass = 1; MEASURE_LOOP_MAX === null || pass <= MEASURE_LOOP_MAX; pass++) {
    st.dirty = false;
    const n = (gateSeq[st.letter] = (gateSeq[st.letter] || 0) + 1);
    const tag = `g${n}`;
    const m = await call("measure", measurePrompt(st.d, tag), {
      label: `measure ${st.letter} ${tag}`,
      role: "measurer",
      schema: MEASURE_SCHEMA,
      letter: st.letter,
      reads: measurerReads,
    });
    if (!m) {
      fail(st, `measure ${st.letter} ${tag}`);
      break;
    }
    for (const x of m.notMeasured) {
      const key = `${st.letter}:${x.id}`;
      if (seenUnmeasurable.has(key)) continue;
      seenUnmeasurable.add(key);
      unmeasurable.push({ letter: st.letter, id: x.id, why: x.why });
      if (x.handout) handout.push({ design: st.letter, id: x.id, why: x.why });
      progress = true;
    }
    if (!(m.answered > 0 && m.resultFile)) break;
    progress = true;
    const fixed = await call(st.model, applyMeasurePrompt(st.d, m.resultFile), {
      label: `apply measure ${st.letter} ${tag}`,
      role: "fixer",
      schema: APPLY_MEASURE_SCHEMA,
      letter: st.letter,
      reads: [
        `${FLOW}/roles/common.md`,
        `${FLOW}/roles/fixer.md`,
        ...FIXER_RULES,
        GOAL,
        `${DIR}/${st.file}`,
        m.resultFile,
      ].map((file) => ({ file })),
      asks: true,
    });
    if (!fixed) {
      fail(st, `apply measure ${st.letter} ${tag}`);
      break;
    }
    absorb(st, fixed);
    // A change of the specification or the approach is reviewed once more; a change of the test
    // viewpoints alone is not. The fixer says what it changed.
    if ((fixed.changed || []).some((x) => x === "specification" || x === "approach"))
      st.reviewDue = true;
  }
  return progress;
}
/**
 * Measures a set of designs at once, then decides what the measurement and the fixers raised for
 * them, until neither has anything new. With `own`, the set is one design whose lane runs, and a
 * decision for another design waits for that design's next fix.
 *
 * @param designs - the designs
 * @param own - whether the set is the design of the calling lane
 */
export async function settle(designs: DesignState[], own: boolean) {
  for (let i = 1; MEASURE_LOOP_MAX === null || i <= MEASURE_LOOP_MAX; i++) {
    const measured = (await Promise.all(designs.map((st) => measureOne(st)))).some(Boolean);
    const decided = await decideFor(designs, false, own);
    if (!measured && !decided) return;
  }
}

/**
 * One handout for the recipient that the project rules name: every request that the measurer handed
 * out, in one file.
 */
export async function handoutPass() {
  if (handout.length && !SKIP_MEASURE) {
    phase("Measure");
    await call(
      "measure",
      `${measurerHead}
Case: the handout. Write ${DIR}/measure-handout.md. The requests: ${JSON.stringify(handout)}. The recipient writes the results of design <letter> to ${DIR}/measure-results-handout-<letter>.md. The code of a request is in ${DIR}/measure-requests-<letter>.md.
Final reply: the schema.`,
      {
        label: "handout",
        role: "measurer",
        schema: {
          type: "object",
          properties: { file: { type: "string" }, reads: READS },
          required: ["file", "reads"],
        },
        reads: measurerReads,
      },
    );
  }
}
