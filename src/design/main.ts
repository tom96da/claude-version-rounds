// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../core/limit.ts";
import { adviceLog } from "./advice.ts";
import { call } from "./asks.ts";
import {
  FLOW,
  GOAL,
  MAX_ROUNDS,
  OPUS_ROUND,
  SKIP_WRITE,
  WHOLE_ROUND,
  WRITER_RULES,
} from "./config.ts";
import { decideAll, decisions, impossible, reportAfterwards } from "./decide.ts";
import { fixAll, unrouted } from "./fix.ts";
import { args } from "./input.ts";
import { handoutPass, settle, wholeUnmeasured } from "./measure.ts";
import { writerPrompt } from "./prompts.ts";
import { readFailures, readUnchecked } from "./reading.ts";
import { reconcile, reconcileReport } from "./reconcile.ts";
import { reviewOne, reviewWhole, wholeRuns } from "./review.ts";
import { WRITE_SCHEMA } from "./schemas.ts";
import {
  absorb,
  fail,
  idle,
  leftOf,
  live,
  newState,
  pending,
  roundOf,
  states,
  handout,
} from "./state.ts";
import type { DesignState } from "./state.ts";
import { checkUnits, unitsTried, writeUnits } from "./units.ts";

/** Runs the round and returns its report. */
export async function main() {
  // Write
  phase("Write");
  states.push(
    ...(
      await parallel(
        args.designs.map((d) => async () => {
          const st = newState(d);
          if (SKIP_WRITE) {
            st.written = true;
            st.born = 1;
            st.dirty = true;
            return st;
          }
          const w = await call(d.model, writerPrompt(d), {
            label: `write ${d.letter} ${d.model}`,
            role: "writer",
            schema: WRITE_SCHEMA,
            letter: d.letter,
            reads: [
              `${FLOW}/roles/common.md`,
              `${FLOW}/roles/writer.md`,
              ...WRITER_RULES,
              GOAL,
            ].map((file) => ({ file })),
            asks: true,
          });
          if (!w) fail(st, `write ${d.letter} ${d.model}`);
          else {
            absorb(st, w);
            st.written = true;
            st.born = 1;
          }
          return st;
        }),
      )
    ).filter((s) => s !== null),
  );

  // Lockstep ticks: in tick t every written design is at its own round t - born + 1.
  await settle(0);
  await reconcile();
  await settle(0);
  let lastTick = 0;
  for (let tick = 1; ; tick++) {
    if (unitsTried && live().every((s) => idle(s, tick))) break;
    lastTick = tick;
    phase("Review");
    const due: { st: DesignState; r: number; model: Model }[] = [];
    for (const st of live()) {
      const r = roundOf(st, tick);
      if (r > MAX_ROUNDS) continue;
      if (r === WHOLE_ROUND) due.push({ st, r, model: "fable" });
      else if (r === OPUS_ROUND || st.secondOpus) due.push({ st, r, model: "opus" });
      else if (r === 1 || pending(st) || st.reviewDue) due.push({ st, r, model: "sonnet" });
    }
    const fableGroup = due.filter((x) => x.model === "fable").map((x) => x.st);
    const results = await parallel([
      ...due.filter((x) => x.model !== "fable").map((x) => () => reviewOne(x.st, x.r, x.model)),
      ...(fableGroup.length ? [() => reviewWhole(fableGroup, tick)] : []),
    ]);
    phase("Fix");
    await fixAll(
      results.filter((x) => x !== null),
      tick,
    );
    await settle(tick);
    // U is written once every other design has had its Fable round and its fixes; U's round 1 is the next tick.
    if (tick === WHOLE_ROUND) {
      await writeUnits(tick);
      await settle(tick);
    }
  }
  // What is left at the end (findings at the cap, questions, failures) is decided, not handed to the owner.
  await decideAll(lastTick, true);
  await settle(lastTick);
  await handoutPass();
  const unitsCheck = await checkUnits();

  const settled = (s: DesignState) => !s.unsettled && !leftOf(s).length;
  return {
    version: args.version,
    // The only list for the owner to act on: features found technically impossible, with the basis
    impossible: impossible.map((d) => ({
      design: d.design,
      feature: d.question,
      decision: d.decision,
      basis: d.basis,
      citations: d.citations,
      measurements: d.measurements,
      removedFrom: d.designs,
      ledger: d.ledger,
    })),
    decisions,
    // every decision the owner reads afterwards, with its reasons (provisional, important kind, approval no)
    reportAfterwards,
    // every call of the adviser: who asked, the kind, the model, the question, the advice and its basis
    advice: { calls: adviceLog.length, entries: adviceLog },
    unitsJson: unitsCheck,
    // the first Fable whole review (the designs written first, at their round 5)
    wholeReview: wholeRuns[0] || null,
    // every Fable whole review, U's own round 5 included
    wholeReviews: wholeRuns,
    // findings with no design that are still waiting (always empty at the end: they are decided)
    unrouted,
    handout,
    // the early comparison of the designs for shared items: whether it ran, whether the agent failed, what it found
    reconcile: reconcileReport,
    unmeasuredClaims: [
      ...states.flatMap((s) => s.unmeasured.map((c) => ({ design: s.letter, claim: c }))),
      ...wholeUnmeasured.map((c) => ({ design: "whole", claim: c })),
    ],
    designs: states.map((s) => ({
      letter: s.letter,
      file: s.file,
      // the rounds counted for the design (a round with nothing to review counts), and the reviews that ran
      rounds: s.written ? Math.min(MAX_ROUNDS, lastTick - s.born + 1) : 0,
      reviews: s.reviews,
      settled: settled(s),
      history: s.history,
      rejected: s.rejected,
      disputedRejections: s.disputed,
      // findings the fixer left without a resolution after the classify call
      unclassified: s.unclassified,
      // agents of the design that gave no answer after one retry (each one decided)
      failures: s.failed,
      // replies that failed the reading check twice; the reply was used as it was
      readFailures: readFailures[s.letter] || [],
      // calls whose reading check gave no answer after its retry; the reply was used unchecked
      readUnchecked: readUnchecked[s.letter] || [],
    })),
  };
}
