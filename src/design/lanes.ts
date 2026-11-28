// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Model } from "../core/limit.ts";
import { MAX_ROUNDS, OPUS_ROUND, U, WHOLE_ROUND } from "./config.ts";
import { applyDecisions, decideFor } from "./decide.ts";
import { copyFor } from "./feedback.ts";
import { fixInbox, route } from "./fix.ts";
import { settle } from "./measure.ts";
import { reviewOne, reviewWhole } from "./review.ts";
import type { DesignState } from "./state.ts";
import { idle, live, pending, states } from "./state.ts";
import { writeUnits } from "./units.ts";
import type { Barrier } from "./wait.ts";
import { barrier, endLane, park, startLane } from "./wait.ts";

/**
 * The model of the review of a design in round r: Fable in the whole round, Opus in the Opus round
 * or after an Opus review with many heavy findings, Sonnet in round 1 or for a fix that needs one;
 * null when the round has nothing to review.
 *
 * @param st - the design
 * @param r - the round
 * @returns the model, or null
 */
function modelFor(st: DesignState, r: number): Model | null {
  if (r === WHOLE_ROUND) return "fable";
  if (r === OPUS_ROUND || st.secondOpus) return "opus";
  if (r === 1 || pending(st) || st.reviewDue) return "sonnet";
  return null;
}

/** The meeting points of the designs written first: their Fable whole review and the units writer. */
interface Points {
  /** The Fable whole review, run once every design reaches its round 5. */
  whole: Barrier<void>;
  /** The units writer, run once every design has had its round 5 and its fixes. */
  units: Barrier<void>;
}

/**
 * The rounds of one design: review, fix the findings and decisions that wait for it, measure and
 * decide, in its own time. A design with nothing to do waits for news from the others; the lane
 * ends at the cap, or once no lane runs.
 *
 * @param st - the design
 * @param points - the meeting points, for a design written first
 */
async function lane(st: DesignState, points: Points | null) {
  let waiting = false;
  try {
    // the decisions of the shared items, before the first review
    await fixInbox(st);
    await applyDecisions(st, []);
    for (st.round = 1; st.round <= MAX_ROUNDS; st.round++) {
      const r = st.round;
      await copyFor(st.letter, "Review");
      if (r === WHOLE_ROUND && points) await points.whole.arrive(st.letter);
      else {
        const model = modelFor(st, r);
        const res = !model
          ? null
          : r === WHOLE_ROUND
            ? await reviewWhole([st])
            : await reviewOne(st, r, model);
        if (res) route(res);
      }
      await fixInbox(st);
      await settle([st], true);
      if (r === WHOLE_ROUND && points) await points.units.arrive(st.letter);
      if (r === MAX_ROUNDS || !idle(st, r + 1)) continue;
      waiting = true;
      if (!(await park(st))) return;
      waiting = false;
    }
  } finally {
    points?.whole.leave(st.letter);
    points?.units.leave(st.letter);
    if (!waiting) endLane();
  }
}

/**
 * Runs the lanes of every written design until the cap or until none has anything left. The
 * designs written first meet for their Fable whole review and again before the units writer; U's
 * lane starts once U is written.
 */
export async function runLanes() {
  const first = live().filter((s) => s.letter !== U);
  const letters = first.map((s) => s.letter);
  const unitsLane: Promise<void>[] = [];
  const startUnits = async () => {
    await copyFor(U, "Units");
    await writeUnits();
    // the questions of the units writer, and the findings that waited for U
    await decideFor(states, false, false);
    const u = live().find((s) => s.letter === U);
    if (!u) return;
    startLane();
    unitsLane.push(lane(u, null));
  };
  const points: Points = {
    whole: barrier(letters, async () => {
      await copyFor("whole", "Whole review");
      const res = await reviewWhole(live().filter((s) => letters.includes(s.letter)));
      if (res) route(res);
    }),
    units: barrier(letters, startUnits),
  };
  for (const _ of first) startLane();
  if (!first.length) await startUnits();
  await Promise.all(first.map((st) => lane(st, points)));
  await Promise.all(unitsLane);
}
