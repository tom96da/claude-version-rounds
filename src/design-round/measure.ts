// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DIR, FIXER_RULES, FLOW, GOAL, MEASURE_LOOP_MAX, SKIP_MEASURE, U } from "./config.ts";
import { call } from "./core/call.ts";
import { READS } from "./core/reads.ts";
import { decideAll } from "./decide.ts";
import { applyMeasurePrompt, measurePrompt, measurerHead, measurerReads } from "./prompts.ts";
import { APPLY_MEASURE_SCHEMA, MEASURE_SCHEMA } from "./schemas.ts";
import { absorb, fail, live } from "./state.ts";

/** Requests that the project hands out to the owner (they could not be measured here) */
export const handout = [];
export const wholeUnmeasured = [];
/**
 * Measurement is a gate. A design is measured until a pass answers nothing new; an answered pass is
 * applied by a fixer, which may add requests. A request that cannot be measured here (it needs
 * another environment, or it could not run) becomes a question of kind "unmeasurable" for the
 * decision agent. Returns true when something was answered or queued.
 */
export const unmeasurable = [];
export const seenUnmeasurable = new Set();
export const gateSeq = {};
export const measureGate = async () => {
  if (SKIP_MEASURE) return false;
  phase("Measure");
  let progress = false;
  await parallel(
    live()
      .filter((s) => s.letter !== U && s.dirty)
      .map((st) => async () => {
        for (let pass = 1; MEASURE_LOOP_MAX === null || pass <= MEASURE_LOOP_MAX; pass++) {
          st.dirty = false;
          const n = (gateSeq[st.letter] = (gateSeq[st.letter] || 0) + 1);
          const tag = `g${n}`;
          const m = await call("measure", measurePrompt(st.d, tag), {
            label: `measure ${st.letter} ${tag}`,
            phase: "Measure",
            schema: MEASURE_SCHEMA,
            letter: st.letter,
            reads: measurerReads,
            retry: false,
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
            phase: "Measure",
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
      }),
  );
  return progress;
};
/**
 * Measure, then decide what the measurement and the fixers raised, until neither has anything new.
 */
export const settle = async (tick) => {
  for (let i = 1; MEASURE_LOOP_MAX === null || i <= MEASURE_LOOP_MAX; i++) {
    const measured = await measureGate();
    const decided = await decideAll(tick, false);
    if (!measured && !decided) return;
  }
};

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
        phase: "Measure",
        schema: {
          type: "object",
          properties: { file: { type: "string" }, reads: READS },
          required: ["file", "reads"],
        },
        reads: measurerReads,
        retry: false,
      },
    );
  }
}
