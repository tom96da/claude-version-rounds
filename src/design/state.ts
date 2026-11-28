// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { isHeavy } from "../core/findings.ts";
import type { FromSchema } from "../core/schema.ts";
import { MAX_ROUNDS, WHOLE_ROUND } from "./config.ts";
import type { DesignDecision } from "./decide.ts";
import type { DesignSpec } from "./input.ts";
import type { FIX_SCHEMA, SCORED } from "./schemas.ts";

/** A finding of a review, with the id and the design the script gave it. */
export interface Finding {
  /** The id, `<letter or "whole">r<round>-<n>`. */
  id: string;
  /** The list of the review it came from. */
  list: "production" | "other";
  /** The letter of the design it names. */
  design: string;
  /** A finding or a suggestion. */
  kind: string;
  /** What is wrong. */
  content: string;
  /** Why it is wrong. */
  evidence: string;
  /** Frequency times severity, for a production finding. */
  score?: number;
  /** The expected effect of a suggestion. */
  effect?: string;
  /** Why it got its score. */
  scoreReason?: string;
}

/** A production finding as a reviewer gives it. */
export type ScoredReply = FromSchema<typeof SCORED>;

/** A finding that went to a fixer, with what the fixer did. */
export interface RoutedFinding extends Finding {
  /** Fixed, rejected, or not classified by the fixer. */
  resolution: string;
  /** The evidence of the fixer. */
  resolutionEvidence?: string;
}

/** What a writer or a fixer replies. */
export type DesignReply = FromSchema<typeof FIX_SCHEMA>;

/** One review of a design, for the final report. */
export interface ReviewEntry {
  /** The round of the design. */
  round: number;
  /** The model of the reviewer. */
  model: string;
  /** The count of production findings. */
  production: number;
  /** The count of heavy findings. */
  heavy: number;
  /** The count of suggestions. */
  suggestions: number;
  /** The count of other findings. */
  other: number;
}

/** What waits for the next fix of a design. */
export interface Inbox {
  /** The findings that name the design. */
  findings: Finding[];
  /** The reports the findings come from, and of an own review that left claims unmeasured. */
  reports: string[];
  /** The decisions the design applies. */
  decisions: DesignDecision[];
}

/** The state of one design during the round. */
export interface DesignState {
  /** The letter of the design. */
  letter: string;
  /** The design file, relative to outDir. */
  file: string;
  /** The model of its writer and fixer. */
  model: DesignSpec["model"];
  /** The design as designs.json gives it. */
  d: DesignSpec;
  /** Whether the design exists. */
  written: boolean;
  /** The round the design is at, 0 before its round 1. */
  round: number;
  /** The findings and decisions of other designs' agents that wait for this design's next fix. */
  inbox: Inbox;
  /** The reviews so far. */
  reviews: number;
  /** The round of the last review. */
  lastReviewed: number;
  /** The next round is reviewed by Opus again. */
  secondOpus: boolean;
  /** A measured result changed the specification or the approach, so it is reviewed once more. */
  reviewDue: boolean;
  /** An agent edited the design or its measure requests since the last measurement pass. */
  dirty: boolean;
  /** The first failure of an agent of this design. */
  unsettled: string | null;
  /** The reviews of the design. */
  history: ReviewEntry[];
  /** The open questions of its writer and fixers. */
  openQuestions: NonNullable<DesignReply["openQuestions"]>;
  /** The keys of the questions of this design that were decided and applied. */
  asked: Record<string, boolean>;
  /** Agents of this design that gave no answer after one retry, waiting for a decision. */
  failures: { what: string; apply: boolean }[];
  /** The labels of the failed agents. */
  failed: string[];
  /** The findings left at the cap were decided. */
  capDecided: boolean;
  /** The findings its fixers rejected. */
  rejected: NonNullable<DesignReply["rejected"]>;
  /** The rejections a reviewer disputed. */
  disputed: { round: number; id: string; content: string }[];
  /** The findings its fixer left unclassified. */
  unclassified: { round: number; id: string; content: string; score?: number }[];
  /** The findings routed to this design since its last review, with the fixer's resolution. */
  previous: RoutedFinding[];
  /** The claims its reviewers could not measure. */
  unmeasured: string[];
}

/** A question for the decision agent. */
export interface DesignQuestion {
  /** The design the question is for. */
  letter: string;
  /** Where the question comes from. */
  kind: string;
  /** The question. */
  question: string;
  /** What the decision agent needs to know besides. */
  context?: string;
  /** Whether the fixers apply the decision. */
  apply: boolean;
}

export const newState = (d: DesignSpec): DesignState => ({
  letter: d.letter,
  file: d.file,
  model: d.model,
  d,
  written: false,
  round: 0,
  inbox: { findings: [], reports: [], decisions: [] },
  reviews: 0,
  lastReviewed: 0,
  secondOpus: false,
  // a measured result changed the specification or the approach: the design is reviewed once more
  reviewDue: false,
  // an agent edited the design or its measure requests since the last measurement pass
  dirty: false,
  // the first failure of an agent of this design (decided by the decision agent)
  unsettled: null,
  history: [],
  openQuestions: [],
  // the keys of the questions of this design that were decided and applied
  asked: {},
  // agents of this design that gave no answer after one retry, waiting for a decision
  failures: [],
  failed: [],
  capDecided: false,
  rejected: [],
  disputed: [],
  unclassified: [],
  // the findings routed to this design since its last review, each with the fixer's resolution
  previous: [],
  unmeasured: [],
});
export const absorb = (st: DesignState, out: Partial<DesignReply> | null) => {
  if (!out) return;
  st.dirty = true;
  // questions accumulate; decideAll skips the ones already decided for this design
  if (out.openQuestions) st.openQuestions.push(...out.openQuestions);
  if (out.rejected) st.rejected.push(...out.rejected);
};
/**
 * Only a heavy finding that the fixer accepted and fixed asks for another review. a heavy
 * unclassified finding also asks for a review, so that a reviewer classifies it.
 */
export const pending = (st: DesignState) =>
  st.previous.some(
    (f) => isHeavy(f) && (f.resolution === "fixed" || f.resolution === "unclassified"),
  );
/**
 * A heavy finding is left at the end when no review confirmed its fix, or when it stayed
 * unclassified; the decision agent decides it.
 */
export const leftOf = (st: DesignState) =>
  st.previous.filter((f) => isHeavy(f) && f.resolution !== "rejected");
/**
 * An agent that failed twice is decided by the decision agent; the script never stops for it. The
 * failure of an apply call of decisions is decided but not applied again (that would loop).
 */
export const fail = (st: DesignState, label: string) => {
  const what = `the agent of "${label}" gave no answer after one retry`;
  st.unsettled ||= what;
  st.failed.push(label);
  st.failures.push({ what, apply: !label.endsWith(" decisions") });
};

/** The state of every design, the units included once they are written. */
export const states: DesignState[] = [];
export const live = () => states.filter((s) => s.written);
/**
 * A design has nothing to do in round r once its cap has passed, or after its Fable round with
 * nothing to review.
 */
export const idle = (st: DesignState, r: number) =>
  r > MAX_ROUNDS || (r > WHOLE_ROUND && !st.secondOpus && !st.reviewDue && !pending(st));
/** Whether findings or decisions of other designs wait for the design's next fix. */
export const hasInbox = (st: DesignState) =>
  st.inbox.findings.length > 0 || st.inbox.decisions.length > 0 || st.inbox.reports.length > 0;
/** Requests that the project hands out to the owner (they could not be measured here) */
export const handout: { design: string; id: string; why: string }[] = [];
/** The requests that could not be measured here, waiting to become questions of kind "unmeasurable" */
export const unmeasurable: { letter: string; id: string; why: string }[] = [];
