/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

import {
  UsageStop,
  copyFor,
  fan,
  feedbackFailures,
  readFailures,
  readUnconfirmed,
  searchText,
  startUsageWatch,
} from "#core";

import { adviceLog } from "./advice.ts";
import { call } from "./asks.ts";
import {
  DIR,
  FLOW,
  GOAL,
  MAX_ROUNDS,
  REPO,
  SKIP_WRITE,
  WRITER_RULES,
  chapterText,
} from "./config.ts";
import {
  applyDecisions,
  decideFor,
  decisions,
  impossible,
  reportAfterwards,
  settle,
} from "./decide.ts";
import { fixInbox, unrouted } from "./fix.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { runLanes } from "./lanes.ts";
import { handoutPass, wholeUnmeasured } from "./measure.ts";
import { reconcile, reconcileReport } from "./reconcile.ts";
import { wholeRuns } from "./review.ts";
import { WRITE_SCHEMA } from "./schemas.ts";
import { absorb, fail, leftOf, live, newState, states, handout } from "./state.ts";
import type { DesignState } from "./state.ts";
import { checkUnits } from "./units.ts";

function writerPrompt(d: DesignSpec) {
  return `Work in ${REPO}. You are the writer of ${DIR}/${d.file} (letter ${d.letter}). Scope: ${d.scope}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/writer.md whole, then the project rules of your role: ${WRITER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.${searchText(DIR)}
Final reply: the schema.`;
}

/** Runs the round and returns its report; a week at its usage threshold ends it early. */
export async function main() {
  startUsageWatch();
  try {
    return await round();
  } catch (e) {
    if (e instanceof UsageStop)
      return {
        stopped: e.message,
        version: args.version,
        designs: states.map((s) => ({ letter: s.letter, file: s.file, written: s.written })),
      };
    throw e;
  }
}

async function round() {
  // 1. write the designs
  phase("Write");
  states.push(
    ...(
      await parallel(
        args.designs.map((d) => async () => {
          const st = newState(d);
          await copyFor(d.letter, "Write");
          if (SKIP_WRITE) {
            st.written = true;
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
          }
          return st;
        }),
      )
    ).filter((s) => s !== null),
  );

  // 2. the lanes
  // The four points where the round waits for every design: the shared items before the first
  // review, the Fable whole review and the units writer (inside the lanes), and the end.
  await fan(states.map((st) => () => settle([st], true)));
  await reconcile();
  await settle(states, false);
  await runLanes();
  // 3. the end
  // What is left at the end (findings and decisions for a design past its cap, findings at the cap,
  // questions, failures) is fixed or decided, not handed to the user.
  await fan(live().map((st) => () => fixInbox(st)));
  await decideFor(states, true, false);
  await fan(live().map((st) => () => applyDecisions(st, [])));
  await settle(states, false);
  // 4. the handout and the check of units.json
  await handoutPass();
  const unitsCheck = await checkUnits();

  const settled = (s: DesignState) => !s.unsettled && !leftOf(s).length;
  return {
    version: args.version,
    // the only list for the user to act on, features found technically impossible, with the basis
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
    // every decision the user reads afterwards, with its reasons (provisional, important kind,
    // approval no)
    reportAfterwards,
    // every call of the adviser: who asked, the kind, the model, the question, the advice and its
    // basis
    advice: { calls: adviceLog.length, entries: adviceLog },
    unitsJson: unitsCheck,
    // the first Fable whole review (the designs written first, at their round 5)
    wholeReview: wholeRuns[0] || null,
    // every Fable whole review, U's own round 5 included
    wholeReviews: wholeRuns,
    // findings with no design that still wait, always empty at the end since they are decided
    unrouted,
    handout,
    // the feedback copies that were not made; their agents read an older copy or none
    feedbackFailures,
    // the early comparison of the designs for shared items: whether it ran, whether the agent
    // failed and what it found
    reconcile: reconcileReport,
    unmeasuredClaims: [
      ...states.flatMap((s) => s.unmeasured.map((c) => ({ design: s.letter, claim: c }))),
      ...wholeUnmeasured.map((c) => ({ design: "whole", claim: c })),
    ],
    designs: states.map((s) => ({
      letter: s.letter,
      file: s.file,
      // the rounds counted for the design (a round with nothing to review counts), and the reviews
      // that ran
      rounds: s.written ? Math.min(MAX_ROUNDS, s.round) : 0,
      reviews: s.reviews,
      settled: settled(s),
      history: s.history,
      rejected: s.rejected,
      disputedRejections: s.disputed,
      // findings the fixer left without a resolution after the classify call
      unclassified: s.unclassified,
      // agents of the design that gave no answer after one retry (each one decided)
      failures: s.failed,
      // replies whose reading check failed; the reply was used as it was
      readFailures: readFailures
        .filter((x) => x.scope === s.letter)
        .map((x) => ({ label: x.label, reasons: x.reasons })),
      // replies without the token of a passing reading check; the reply was used as it was
      readUnconfirmed: readUnconfirmed
        .filter((x) => x.scope === s.letter)
        .map((x) => ({ label: x.label, reason: x.reason })),
    })),
  };
}
