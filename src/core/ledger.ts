// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { runTool, stdin, toolSchema } from "./runner.ts";
import type { FromSchema } from "./schema.ts";
import { field } from "./schema.ts";

/** What verify-basis.mjs prints after an append. */
export type VerifyOutput = FromSchema<typeof VERIFY_TOOL_SCHEMA>;

/** What the decision record takes of an answer. */
export interface LedgerAnswer {
  /** The decision. */
  decision: string;
  /** What it rests on. */
  basis?: string;
  /** The quoted passages of the basis. */
  citations?: { file: string; line?: number; quote: string }[];
  /** The measurements of the basis. */
  measurements?: { id: string; file: string }[];
  /** Whether the decision is provisional. */
  provisional?: boolean;
  /** The important kind of the project rules that the decision changes. */
  importantKind?: string;
  /** The answer to an approval question. */
  approval?: string;
  /** The design whose purpose or specification the decision changes. */
  designChange?: string;
  /** The options a method question considered. */
  options?: { option: string; why: string }[];
  /** The line of a standard the decision proposes. */
  proposedStandard?: string;
  /** Decided or impossible. */
  outcome?: string;
  /** The decision was made by the recovery role. */
  recovery?: boolean;
  /** The entry of the record that this decision replaces. */
  supersedes?: string;
}

/** Where the decision record lives and how verify-basis.mjs is run on it. */
export interface LedgerPlace {
  /** The path of verify-basis.mjs. */
  tool: string;
  /** The repository the citations are read from. */
  root: string;
  /** The decision record. */
  file: string;
}

/** An entry of the decision record, as the script reads it. */
export interface LedgerResult {
  /** The id of the entry. */
  entry: string;
  /** Whether every citation and measurement of the basis held. */
  basisVerified: boolean;
  /** The parts of the basis that did not hold, as `<item>: <reason>`. */
  unverified: string[];
}

/** The JSON verify-basis.mjs prints. */
export const VERIFY_TOOL_SCHEMA = toolSchema({
  entry: { type: "string" },
  items: {
    type: "array",
    items: {
      type: "object",
      properties: { ok: { type: "boolean" }, item: { type: "string" }, reason: { type: "string" } },
      required: ["ok", "item", "reason"],
    },
  },
});

/** The JSON search-record.mjs --show prints. */
const SHOW_TOOL_SCHEMA = toolSchema({ superseded: { type: "string" } });

/** The decision record of the run, set by `setLedger`. */
const place: LedgerPlace = { tool: "", root: "", file: "" };

/**
 * Sets the decision record and its tool. Call it before the first decision.
 *
 * @param p - the record, the repository its citations are read from and the path of
 *   verify-basis.mjs
 */
export function setLedger(p: LedgerPlace) {
  Object.assign(place, p);
}

/**
 * Reads an entry from the output of verify-basis.mjs.
 *
 * @param v - the output, or null when there is none
 * @returns the entry, or null when nothing was appended
 */
export function ledgerResult(v: VerifyOutput | null | undefined): LedgerResult | null {
  if (!v || !v.entry) return null;
  return {
    entry: v.entry,
    basisVerified: v.ok,
    unverified: (v.items || []).filter((x) => !x.ok).map((x) => `${x.item}: ${x.reason}`),
  };
}

/**
 * Whether the entry an answer appended only refers to an earlier decision (sameAs), which has the
 * basis and went through its own checks.
 *
 * @param v - the output of verify-basis.mjs, or nothing
 * @returns true when the reference held
 */
export function followsRecord(v: VerifyOutput | null | undefined) {
  return !!v?.ok && (v.items || []).some((x) => x.ok && x.item.startsWith("sameAs "));
}

/**
 * The text that tells a decision agent to append its own decision, at the end of its prompt.
 *
 * @param from - who asked, as the entry names it
 * @param question - the question
 * @returns the text, starting with a line break
 */
export function appendText(from: string, question: string) {
  return `
When your outcome is "decided" or "impossible", your answer cites a passage or a measurement (or follows a decision of the record, see sameAs), it is not provisional and its form follows your role file, append it to the decision record as your last step: fill the JSON line below from your final reply (impossible is true for the outcome "impossible"), run the command, and return the JSON it prints, unchanged, as "ledger". Otherwise leave "ledger" out. When the case is the same as one decision of the record that you read whole (\`--show\`) and your answer follows it, put its id in "sameAs" and cite nothing: the record then gets a short entry that only refers to it. Leave "sameAs" empty otherwise.
node ${place.tool} ${place.root} --append ${place.file} <<'BASIS_JSON'
{"citations": [...], "measurements": [...], "entry": {"from": ${JSON.stringify(from)}, "question": ${JSON.stringify(question)}, "decision": "...", "basis": "...", "provisional": false, "importantKind": "...", "approval": "...", "designChange": "...", "options": [...], "proposedStandard": "...", "impossible": false, "sameAs": ""}}
BASIS_JSON`;
}

/**
 * The text that tells an agent to search the record before it asks or decides. The tool sits beside
 * verify-basis.mjs.
 *
 * @param dir - the output directory of the version, where the measure results are
 * @returns the text, starting with a line break
 */
export function searchText(dir: string) {
  const tool = place.tool.replace(/[^/]*$/, "search-record.mjs");
  return `
Before you ask or decide, search the record for the same case: run \`node ${tool} ${dir} --record ${place.file} <the words of your question>\`. It prints the best matches among the decisions and the measure results (add \`--kind decisions\` or \`--kind measures\` to look at one of them), and \`--show <id>\` prints one entry whole. Hashes and decision ids in your words are ignored. A decision of the record is followed when the case is the same and its basis still holds: do not ask or decide it again, and name its id. A measure result that answers a request is cited, not measured again.`;
}

/**
 * Has a runner look up a decision that an agent names as the answer to what it would ask.
 *
 * @param label - the display label of the runner
 * @param dir - the output directory of the version
 * @param id - the id the agent gave
 * @param phase - the phase of the caller
 * @returns true when the record holds the decision and no later one replaces it
 */
export async function holdsDecision(label: string, dir: string, id: string, phase: string) {
  if (!/^D\d+$/.test(id)) return false;
  const tool = place.tool.replace(/[^/]*$/, "search-record.mjs");
  const command = `node ${tool} ${dir} --record ${place.file} --show ${id}`;
  const shown = await runTool(label, command, SHOW_TOOL_SCHEMA, phase);
  return !!shown?.ok && !shown.superseded;
}

/**
 * Has a runner append a decision with verify-basis.mjs, which checks the basis, locks the record
 * and picks the id.
 *
 * @param label - the display label of the runner
 * @param phase - the phase of the caller
 * @param from - who asked, as the entry names it
 * @param question - the question
 * @param d - the answer
 * @param reasons - the reasons of "report afterwards" that the answer does not carry
 * @returns the entry, or null when nothing was appended
 */
export async function appendLedger(
  label: string,
  phase: string,
  from: string,
  question: string,
  d: LedgerAnswer,
  reasons: string[] = [],
) {
  const input = {
    citations: d.citations || [],
    measurements: d.measurements || [],
    entry: {
      from,
      question,
      decision: d.decision,
      basis: d.basis || "",
      provisional: !!d.provisional,
      reportAfterwards: reasons,
      importantKind: d.importantKind || "",
      approval: d.approval || "",
      designChange: d.designChange || "",
      options: d.options || [],
      proposedStandard: d.proposedStandard || "",
      impossible: d.outcome === "impossible",
      recovery: !!d.recovery,
      ...(d.supersedes ? { supersedes: d.supersedes } : {}),
    },
  };
  const v = await runTool(
    label,
    `node ${place.tool} ${place.root} --append ${place.file}${stdin("BASIS_JSON", input)}`,
    VERIFY_TOOL_SCHEMA,
    phase,
  );
  return ledgerResult(v);
}

/**
 * The request not to append a decision twice, for a call that repeats one whose reply appended.
 *
 * @param out - the reply of the earlier call
 * @returns the text, empty when the reply appended nothing
 */
export function appendedText(out: unknown) {
  const entry = field(field(out, "ledger"), "entry");
  return typeof entry === "string" && entry
    ? ` Your reply appended ${entry} to the decision record: when your decision stays the same, do not append again and return that "ledger" unchanged; when it changes, append the new decision with "supersedes": "${entry}" in its entry.`
    : "";
}
