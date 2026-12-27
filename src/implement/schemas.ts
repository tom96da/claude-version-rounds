// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { DECIDE_FIELDS, decideLast, PREVIOUS, STR, STRS, toolSchema } from "#core";

import { ASK_KINDS } from "./config.ts";

/**
 * A consultation schema; the dependents and the plan fields are there only where a site
 * offers them.
 */
type ConsultSchema = {
  type: "object";
  properties: { choice: { enum: readonly string[] } } & typeof CONSULT_FIELDS & {
      dependents: typeof DEPENDENTS;
    } & typeof PLAN_FIELDS;
  required: readonly ("choice" | keyof typeof CONSULT_FIELDS)[];
};

/** What an implementer or a fixer asks the adviser. */
export const ASKS = {
  type: "array",
  items: {
    type: "object",
    properties: { kind: { enum: ASK_KINDS }, question: STR, context: STR },
    required: ["kind", "question", "context"],
  },
} as const;

/** The suppressions an implementer or a fixer made as a last resort. */
export const SUPPRESSIONS = {
  type: "array",
  items: { type: "object", properties: { place: STR, reason: STR }, required: ["place", "reason"] },
} as const;

export const PATHS = {
  type: "array",
  items: { type: "object", properties: { path: STR, reason: STR }, required: ["path", "reason"] },
} as const;

export const FINDING = {
  type: "object",
  properties: { id: STR, content: STR, evidence: STR, commit: STR },
  required: ["id", "content", "evidence", "commit"],
} as const;

/**
 * Kind finding is a problem to fix; kind suggestion is an idea (developer experience, performance)
 * with its expected effect, which starts no review round and is never unresolved when declined.
 */
export const SCORED = {
  type: "object",
  properties: {
    ...FINDING.properties,
    kind: { enum: ["finding", "suggestion"] },
    effect: STR,
    score: { type: "number", minimum: 1, maximum: 10 },
    scoreReason: STR,
  },
  required: [...FINDING.required, "kind", "score", "scoreReason"],
} as const;

export const IMPL_SCHEMA = {
  type: "object",
  properties: {
    report: STR,
    adviceRequests: ASKS,
    suppressions: SUPPRESSIONS,
    designDeviations: {
      type: "array",
      items: {
        type: "object",
        properties: { what: STR, section: STR, reason: STR, evidence: STR },
        required: ["what", "section", "reason", "evidence"],
      },
    },
    changedPaths: STRS,
    outsideFiles: PATHS,
    message: {
      type: "string",
      description:
        "the commit message of the unit when you built it: the planned title, then the body by the message rules; no trailers, the script adds them. Empty when the unit is not built.",
    },
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: { question: STR, context: STR, options: STRS },
        required: ["question", "context"],
      },
    },
    commands: {
      type: "array",
      items: {
        type: "object",
        properties: { cmd: STR, exit: { type: "number" } },
        required: ["cmd", "exit"],
      },
    },
    blocked: {
      type: "string",
      description:
        "why the unit cannot be built in this worktree as it is (a unit it builds on is missing underneath, a wrong base); empty when you built it. A blocked unit is never committed.",
    },
    noChange: { type: "boolean" },
    noChangeReason: STR,
    neededSpecs: {
      type: "array",
      items: {
        type: "object",
        properties: { path: STR, url: STR, reason: STR },
        required: ["path", "url", "reason"],
      },
    },
  },
  required: ["report", "changedPaths", "outsideFiles", "questions", "commands", "blocked"],
} as const;

export const COMMIT_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    sha: STR,
    message: STR,
    headMoved: { type: "boolean" },
    deviations: PATHS,
    undeclared: STRS,
    note: STR,
  },
  required: ["ok", "sha", "message", "headMoved", "deviations", "undeclared"],
} as const;

export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    report: STR,
    production: { type: "array", items: SCORED },
    other: { type: "array", items: SCORED },
    previous: PREVIOUS,
    unmeasured: STRS,
  },
  required: ["report", "production", "other", "previous", "unmeasured"],
} as const;

export const FIX_SCHEMA = {
  type: "object",
  properties: {
    resolutions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: STR,
          resolution: { enum: ["fixed", "rejected", "escalated", "declined", "decided"] },
          record: STR,
          speed: { type: "boolean" },
          productionChanged: { type: "boolean" },
          evidence: STR,
        },
        required: ["id", "resolution", "productionChanged", "evidence"],
      },
    },
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: { commit: STR, message: STR },
        required: ["commit", "message"],
      },
    },
    changesByCommit: {
      type: "array",
      items: {
        type: "object",
        properties: { commit: STR, paths: STRS, note: STR },
        required: ["commit", "paths"],
      },
    },
    outsideFiles: PATHS,
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: { question: STR, context: STR },
        required: ["question", "context"],
      },
    },
    adviceRequests: ASKS,
    suppressions: SUPPRESSIONS,
  },
  required: ["resolutions", "changesByCommit", "outsideFiles", "questions"],
} as const;

export const MEASURE_SCHEMA = {
  type: "object",
  properties: {
    resultFile: STR,
    answered: { type: "number" },
    failed: {
      type: "array",
      items: { type: "object", properties: { id: STR, reason: STR }, required: ["id", "reason"] },
    },
    needsMac: {
      type: "array",
      items: { type: "object", properties: { id: STR, reason: STR }, required: ["id", "reason"] },
    },
  },
  required: ["resultFile", "answered", "failed", "needsMac"],
} as const;

export const STEPS_SCHEMA = {
  type: "object",
  properties: { summary: STR, done: { type: "boolean" } },
  required: ["summary"],
} as const;

/** The JSON unit-commit.mjs prints; each mode prints its own fields. */
export const UNIT_TOOL_SCHEMA = toolSchema({
  sha: STR,
  subject: STR,
  files: STRS,
  truncated: { type: "boolean" },
  lost: STRS,
  units: {
    type: "array",
    items: {
      type: "object",
      properties: { unit: STR, new: STR, subject: STR },
      required: ["unit", "new"],
    },
  },
  moved: { type: "object", additionalProperties: STR },
  below: STR,
  head: STR,
  holds: STRS,
  folded: { type: "boolean" },
  detail: STRS,
  message: STR,
  headMoved: { type: "boolean" },
  undeclared: STRS,
  branch: STR,
  movedFrom: STR,
  snapshot: {
    type: "object",
    properties: {
      branches: { type: "object", additionalProperties: STR },
      worktrees: STRS,
      remote: STR,
    },
    required: ["branches", "worktrees", "remote"],
  },
});

/**
 * The fields that a reply of each mode must hold, beside ok and errors: a runner that copies the
 * output of the tool cannot leave them out. The tool prints them empty when it fails.
 */
export const UNIT_REQUIRED: Record<string, string[]> = {
  record: ["sha", "subject"],
  remap: ["units", "below"],
  batch: ["sha", "units"],
  verify: ["head", "below", "holds", "units"],
  point: ["sha", "units"],
  commit: ["sha", "message", "headMoved"],
  strip: ["moved"],
};

/** The JSON clean-unit.mjs prints. */
export const CLEAN_TOOL_SCHEMA = toolSchema({
  stop: { type: "boolean" },
  message: STR,
  removed: STRS,
  kept: STRS,
  freeBefore: { type: "number" },
  freeAfter: { type: "number" },
  removedBytes: { type: "number" },
});
export const GIT_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" }, note: STR, detail: STRS },
  required: ["ok", "note"],
} as const;

/** A git step whose answer is one commit: the sha is its own field, never text in the note. */
export const SHA_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    sha: { type: "string", pattern: "^([0-9a-f]{40})?$" },
    note: STR,
    detail: STRS,
  },
  required: ["ok", "sha"],
} as const;

/**
 * Whether a string is the full sha of a commit.
 *
 * @param s - The answer of an agent
 * @returns true for 40 lowercase hexadecimal digits
 */
export function isSha(s: string | undefined): boolean {
  return typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
}

export const INTEGRATE_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    commits: {
      type: "array",
      items: {
        type: "object",
        properties: { unit: STR, old: STR, new: STR },
        required: ["unit", "old", "new"],
      },
    },
    conflicts: {
      type: "array",
      items: {
        type: "object",
        properties: { file: STR, resolution: STR, beyondMarkers: { type: "boolean" }, paths: STRS },
        required: ["file", "resolution", "beyondMarkers"],
      },
    },
    specConflicts: {
      type: "array",
      description:
        "conflicts whose two designed behaviours cannot both be kept, which you resolved by keeping the behaviour of the base",
      items: {
        type: "object",
        properties: {
          file: STR,
          behaviours: {
            type: "string",
            description: "both behaviours, the unit of each, and the one the resolution keeps",
          },
        },
        required: ["file", "behaviours"],
      },
    },
    unsolved: {
      type: "string",
      description:
        "why the integration could not be finished at all (the tree is restored from the backup); empty otherwise",
    },
    note: STR,
  },
  required: ["ok", "commits", "conflicts", "unsolved", "note"],
} as const;

export const CLEAN_SCHEMA = {
  type: "object",
  properties: {
    removed: STRS,
    kept: {
      type: "array",
      items: {
        type: "object",
        properties: { name: STR, place: STR, reason: STR },
        required: ["name", "place", "reason"],
      },
    },
    evidence: {
      type: "array",
      items: {
        type: "object",
        properties: { name: STR, status: STR, cherry: STR },
        required: ["name", "status", "cherry"],
      },
    },
  },
  required: ["removed", "kept", "evidence"],
} as const;

export const LOG_SCHEMA = {
  type: "object",
  properties: {
    prs: {
      type: "array",
      items: {
        type: "object",
        properties: {
          branch: STR,
          commits: {
            type: "array",
            items: {
              type: "object",
              properties: { sha: STR, message: STR },
              required: ["sha", "message"],
            },
          },
        },
        required: ["branch", "commits"],
      },
    },
  },
  required: ["prs"],
} as const;

export const GATHER_SCHEMA = {
  type: "object",
  properties: {
    lanes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: STR,
          status: STR,
          cherry: STR,
          plus: {
            type: "array",
            items: {
              type: "object",
              properties: { sha: STR, unit: STR },
              required: ["sha", "unit"],
            },
          },
        },
        required: ["name", "status", "cherry"],
      },
    },
  },
  required: ["lanes"],
} as const;

/**
 * The bench reports numbers only. Before is the baseline or the build before a change, and after
 * is this build.
 */
export const BENCH_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    resultFile: STR,
    scenarios: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: STR,
          before: { type: "number" },
          after: { type: "number" },
          beforeSpread: { type: "number" },
          afterSpread: { type: "number" },
        },
        required: ["name", "before", "after", "beforeSpread", "afterSpread"],
      },
    },
    note: STR,
  },
  required: ["ok", "resultFile", "scenarios", "note"],
} as const;

/** The choices of a consultation; a site offers only the ones it can apply. */
export const CHOICES = ["continue", "partial", "skip", "stop"];

/** The choices at a failure of a unit before its commit, the plan changes among them. */
export const UNIT_CHOICES = ["skip", "defer", "move", "split", "need", "rewind", "repair", "stop"];

/**
 * The choices of a consultation that change the plan. defer, move and split apply to a unit that
 * has no record and does not run (the unit of the ticket may, since its edits are saved and taken
 * out first); need puts units into the needs of one, so its lane is rebased onto them; rewind goes
 * back in the lane.
 */
export const PLAN_CHOICES = ["defer", "move", "split", "need", "rewind"];

/** How a dependent of a skipped unit goes on. */
export const WAYS = ["continue", "defer", "skip"];

/** The fields of a plan change (roles/decider.md, "A consultation"). */
export const PLAN_FIELDS = {
  target: {
    type: "string",
    description:
      "defer, move, split, need: the unit that changes (empty: the unit of the ticket); rewind: the unit of this lane to go back to",
  },
  addNeeds: {
    type: "array",
    description:
      "need: the units that go into the needs of the target and out of its after; its lane is rebased onto their commits before it starts again",
    items: STR,
  },
  after: { type: "string", description: "defer: the unit it goes behind" },
  lane: { type: "string", description: "move: the lane it moves to (empty: its own)" },
  pr: { type: "string", description: "move: the PR it moves to (empty: its own)" },
  parts: {
    type: "array",
    description:
      "split: the parts in order; they become <unit>-1, <unit>-2, ... with the design and the section of the unit",
    items: {
      type: "object",
      properties: { title: STR, files: STRS, needs: STRS },
      required: ["title", "files", "needs"],
    },
  },
} as const;

/** The fields of a repair (roles/decider.md, "A consultation"). */
export const REPAIR_FIELDS = {
  repair: {
    type: "string",
    description: "repair: what the recovery role has to change in git, in words",
  },
  contains: {
    type: "array",
    description: "repair: the units of other lines whose commits the line must hold afterwards",
    items: STR,
  },
} as const;

/** The fields of a consultation answer that every site asks for. */
const CONSULT_FIELDS = {
  reason: STR,
  basis: STR,
  leaveOut: STR,
  citations: {
    type: "array",
    items: {
      type: "object",
      properties: { file: STR, line: { type: "number" }, quote: STR },
      required: ["file", "quote"],
    },
  },
  designChange: {
    type: "string",
    description:
      "the design whose purpose or specification the answer changes, and what changes; empty when none changes",
  },
} as const;

/** The way each dependent of a skipped unit goes on. */
const DEPENDENTS = {
  type: "array",
  description:
    "for skip: every unit of the dependents of the ticket, with its way, what it misses and what it uses instead",
  items: {
    type: "object",
    properties: {
      unit: STR,
      way: { enum: WAYS },
      missing: STR,
      instead: STR,
      after: {
        type: "string",
        description: "for defer: the unit it goes behind; empty: it is held back",
      },
    },
    required: ["unit", "way", "missing", "instead", "after"],
  },
} as const;

/**
 * The schema of a consultation answer at a site; the dependents and the plan fields are there only
 * where the site offers them.
 *
 * @param choices - the choices the site can apply
 * @param deps - the dependents of the unit, for a skip
 * @returns the schema
 */
export function consultSchema(choices: readonly string[], deps: readonly unknown[] = []) {
  return {
    type: "object",
    properties: {
      choice: { enum: choices },
      ...CONSULT_FIELDS,
      ...(deps.length ? { dependents: DEPENDENTS } : {}),
      ...(choices.some((c) => PLAN_CHOICES.includes(c)) ? PLAN_FIELDS : {}),
      ...(choices.includes("repair") ? REPAIR_FIELDS : {}),
    },
    required: [
      "choice",
      "reason",
      "basis",
      "leaveOut",
      "citations",
      "designChange",
      ...(deps.length ? ["dependents"] : []),
      ...(choices.some((c) => PLAN_CHOICES.includes(c)) ? Object.keys(PLAN_FIELDS) : []),
      ...(choices.includes("repair") ? Object.keys(REPAIR_FIELDS) : []),
    ],
  } as ConsultSchema;
}

export const RECOVERY_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean", description: "true when the work can go on" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: { what: STR, why: STR, check: STR },
        required: ["what", "why", "check"],
      },
    },
    consult: {
      type: "string",
      description: "a plan change that the work needs, for the decision agent; empty otherwise",
    },
    note: STR,
  },
  required: ["ok", "actions", "consult", "note"],
} as const;

export const LEAVEOUT_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    note: STR,
    patch: STR,
    leftOut: {
      type: "array",
      items: { type: "object", properties: { test: STR, cause: STR }, required: ["test", "cause"] },
    },
    existing: {
      type: "array",
      items: { type: "object", properties: { test: STR, step: STR }, required: ["test", "step"] },
    },
  },
  required: ["ok", "note", "patch", "leftOut", "existing"],
} as const;

export const AUDIT_SCHEMA = {
  type: "object",
  properties: {
    confirmed: { type: "boolean" },
    summary: STR,
    evidence: STR,
    change: STR,
    resultFile: STR,
  },
  required: ["confirmed", "summary", "evidence", "change", "resultFile"],
} as const;

/**
 * The confidence is not reported, since the script derives it from whether verify-basis.mjs could
 * verify the basis. The answer forms follow roles/decider.md: questionKind, approval for an
 * approval question, options for a method question.
 */
export const DECIDE_SCHEMA = {
  type: "object",
  properties: {
    outcome: DECIDE_FIELDS.outcome,
    adviceRequest: DECIDE_FIELDS.adviceRequest,
    decision: DECIDE_FIELDS.decision,
    basis: DECIDE_FIELDS.basis,
    citations: DECIDE_FIELDS.citations,
    measurements: DECIDE_FIELDS.measurements,
    provisional: DECIDE_FIELDS.provisional,
    needsMac: { type: "boolean" },
    importantKind: DECIDE_FIELDS.importantKind,
    designChange: {
      type: "string",
      description:
        "the design whose purpose or specification the decision changes, and what changes; empty when none changes",
    },
    questionKind: DECIDE_FIELDS.questionKind,
    approval: DECIDE_FIELDS.approval,
    options: DECIDE_FIELDS.options,
    units: {
      type: "array",
      items: STR,
      description: "for impossible: the units that depend on the feature",
    },
    proposedStandard: DECIDE_FIELDS.proposedStandard,
    ledger: DECIDE_FIELDS.ledger,
    planChange: {
      type: "string",
      description:
        "the change of the plan or of the lane that must happen before the asker can go on (for example 'C-2 needs F-4: the lane WC is rebased onto F-4'); empty when your decision can be followed in the worktree as it is. Writing it in decision alone changes nothing.",
    },
    codeChange: STR,
    measureRequests: DECIDE_FIELDS.measureRequests,
  },
  required: [
    "outcome",
    "decision",
    "basis",
    "citations",
    "measurements",
    "provisional",
    "needsMac",
    "importantKind",
    "designChange",
    "planChange",
    "questionKind",
    "approval",
    "options",
    "units",
    "proposedStandard",
    "measureRequests",
  ],
} as const;

/** The last round of a question can only decide, since no measurement and no advice is left. */
export const DECIDE_LAST = decideLast(DECIDE_SCHEMA);
