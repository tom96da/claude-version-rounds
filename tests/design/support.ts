// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { readFile } from "node:fs/promises";
import path from "node:path";

import { deciderAppends, verifyOutput } from "../support/ledger.ts";
import type { LedgerInput } from "../support/ledger.ts";
import { Runtime } from "../support/runtime.ts";
import type { Call, Finding, Read, Reply, Rule, Schema, ToolOutput } from "../support/runtime.ts";

/** A design of the input. */
export interface DesignInput {
  letter: string;
  file: string;
  chapter?: string;
}

/** The input of the design round, as the checks read it. */
export interface DesignArgs {
  version: string;
  designs: DesignInput[];
  units: DesignInput;
  root: string;
  outDir: string;
  flowDir: string;
  toolsDir: string;
  goal: string;
  skipWrite: boolean;
  skipMeasure: boolean;
  maxOpus?: number;
  maxFable?: number;
  maxAskRounds?: number;
  measureLoopMax?: number;
  project: { maxOpus?: number; maxFable?: number; askKinds: Record<string, string[]> };
  rules: { common: string[]; roles: Record<string, string[]> };
  [key: string]: unknown;
}

/** A decision of the result. */
export interface Decision {
  id: string;
  design: string;
  designs: string[];
  question: string;
  decision: string;
  outcome: string;
  kind?: string;
  provisional?: boolean;
  importantKind?: string;
  approval?: string;
  ledger?: string;
  measureRequests?: unknown[];
}

/** The result of the design round, as the checks read it. */
export interface DesignResult {
  designs?: Array<{
    letter: string;
    history: Array<{ round: number; model: string }>;
    settled?: boolean;
    unclassified?: Array<{ id: string }>;
    disputedRejections?: Array<{ id: string }>;
    readFailures?: Array<{ label: string }>;
    readUnchecked?: string[];
    [key: string]: unknown;
  }>;
  decisions?: Decision[];
  impossible?: Array<{ feature: string; removedFrom: string[] }>;
  reportAfterwards?: Array<{ id: string; reportAfterwards: string[] }>;
  advice?: { calls: number; entries: Array<{ model: string }> };
  handout?: Array<{ design: string; id: string }>;
  unitsJson?: { warnings: string[]; warningsByFile?: Array<{ file: string; count: number }> };
  feedbackFailures?: Array<{ key: string; reason: string }>;
  wholeReview?: { round?: number };
  unrouted?: unknown[];
  [key: string]: unknown;
}

/** A finished run of the design round. */
export interface DesignRun {
  rt: Runtime;
  calls: Call[];
  out: DesignResult | null;
  error: Error | null;
  args: DesignArgs;
  src: string;
  /** The letter of the units design. */
  U: string;
  /** The entries of the decision record that a later entry replaced. */
  superseded: Set<string>;
}

/** A scenario: its fake replies and what it sets on the input. */
export interface DesignScenario {
  rules?: Rule[];
  args?: Partial<DesignArgs>;
  /** The agents run check-reads themselves and return its JSON, as their prompt tells them. */
  selfCheck?: boolean;
}

const ROOT = path.resolve(import.meta.dir, "../..");
const SRC = await readFile(path.join(ROOT, "workflows/design.js"), "utf8");
const FIXTURE = await readFile(path.join(import.meta.dir, "fixtures/designs.json"), "utf8");

/** A decision with one citation that verifies. */
export const DECIDED: Reply = {
  outcome: "decided",
  decision: "decided by the rules",
  basis: "RULES.md:1",
  citations: [{ file: "RULES.md", line: 1, quote: "rule" }],
  measurements: [],
  provisional: false,
  importantKind: "",
  questionKind: "fact",
  approval: "",
  options: [],
  proposedStandard: "",
  designs: [],
};

/**
 * A finding of a review.
 *
 * @param score - its score
 * @param content - its text
 * @param extra - more fields, such as the design it names
 * @returns the finding
 */
export const heavy = (score: number, content = "a heavy finding", extra = {}): Finding => ({
  content,
  evidence: "src/a.src:10",
  score,
  scoreReason: "r",
  ...extra,
});

/**
 * The finding ids that a prompt holds.
 *
 * @param prompt - the prompt
 * @returns the ids, each once
 */
export const idsIn = (prompt: string): string[] => [
  ...new Set([...prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1] ?? "")),
];

/**
 * The design a label works on; "fix units.json <n>" edits the units design.
 *
 * @param label - the label of a call
 * @param U - the letter of the units design
 * @returns the letter, or undefined
 */
export const letterOf = (label: string, U: string): string | undefined =>
  label.startsWith("fix units.json")
    ? U
    : /^(?:write|review|fix|apply measure) (\S+)/.exec(label)?.[1];

const heredoc = (prompt: string, tag: string): unknown =>
  JSON.parse(new RegExp(`<<'${tag}'\\n(.*)\\n${tag}`, "s").exec(prompt)?.[1] ?? "{}");

/** The fake check-reads.mjs fails a read whose linesRead is short or whose quote says FIRSTLINE. */
const checkReads = (inp: { reads?: Read[] }): Reply => {
  const items = (inp.reads ?? []).map((r) => ({
    file: r.file,
    ok: r.linesRead === r.totalLines && !r.quote.includes("FIRSTLINE"),
    reason: r.linesRead === r.totalLines ? "the quote is on line 1" : `linesRead ${r.linesRead}`,
  }));
  return { ok: items.every((x) => x.ok), errors: [], items };
};

/** The reply that the schema of a call asks for, with every required field at its default. */
const fromSchema = (s: Schema | undefined): unknown => {
  if (!s) return null;
  if (s.type === "object")
    return Object.fromEntries((s.required ?? []).map((k) => [k, fromSchema(s.properties?.[k])]));
  return (
    ({ string: "x", number: 0, array: [], boolean: true } as Record<string, unknown>)[
      s.type ?? ""
    ] ?? null
  );
};

/**
 * Runs the design round on the fixture input.
 *
 * @param scenario - the fake replies and input of the scenario
 * @returns the run
 */
export async function runDesign(scenario: DesignScenario = {}): Promise<DesignRun> {
  const args = JSON.parse(FIXTURE) as DesignArgs;
  // the fixture may skip the writers and the measurement; the scenarios run them unless they say
  args.skipWrite = false;
  args.skipMeasure = false;
  Object.assign(args, scenario.args);
  args.rules ??= {
    common: ["rules/common.md"],
    roles: {
      decider: ["rules/decider.md"],
      writer: ["rules/writer.md"],
      reviewer: [
        "rules/review.md",
        "rules/reviewer.md",
        "rules/REVIEW-CRITERIA.md",
        "rules/STYLE-RULES.md",
        "rules/TEST-RULES.md",
      ],
      wholeReviewer: ["rules/review.md", "rules/whole-reviewer.md", "rules/REVIEW-CRITERIA.md"],
      measurer: ["rules/measurer.md"],
      adviser: ["rules/adviser.md"],
      unitsWriter: ["rules/units-writer.md"],
    },
  };
  args.root ??= import.meta.dir;
  args.outDir ??= `design/${args.version}`;
  args.flowDir ??= path.relative(args.root, path.join(ROOT, "skills/design")) || ".";
  args.toolsDir ??= path.relative(args.root, path.join(ROOT, "tools"));
  args.project ??= {
    askKinds: {
      design: ["test platform", "library source", "code reading", "browser or standard text"],
    },
  };
  args.goal ??= `${args.outDir}/purpose.md`;
  for (const d of args.designs) d.chapter ||= `Chapter ${d.letter}`;

  let entries = 0;
  const superseded = new Set<string>();
  // the designs whose first measurement pass answered
  const measured = new Set<string>();
  const defaults: Rule[] = [
    { on: /^readcheck /, reply: (c) => checkReads(heredoc(c.prompt, "READS_JSON") as never) },
    {
      on: /^measure /,
      reply: (c) => {
        const x = /a measurement pass for design (\w+)/.exec(c.prompt)?.[1];
        // a measurement that the decision agent asked for answers its request
        if (!x || !measured.has(x)) {
          if (x) measured.add(x);
          return { answered: 1, resultFile: "measure-results.md" };
        }
        return { answered: 0 };
      },
    },
    { on: /^decide /, reply: DECIDED },
    {
      on: /^ledger /,
      reply: (c) => verifyOutput(heredoc(c.prompt, "BASIS_JSON") as LedgerInput, `D${++entries}`),
    },
    {
      on: /^fix [A-Z]+ r\d+( decisions)?( classify| retry| asked)?( reread)?$/,
      reply: (c) => ({
        resolutions: idsIn(c.prompt).map((id) => ({
          id,
          resolution: "fixed",
          evidence: "section 1",
        })),
      }),
    },
    // any other call answers with the defaults of its schema
    { on: /(?:)/, reply: {} },
  ];
  const rt = new Runtime({
    rules: [...(scenario.rules ?? []), ...defaults],
    delay: (c) => (c.model === "opus" || c.model === "fable" ? 3 : 1),
    finish: (r, c) => {
      let reply = r && { ...(fromSchema(c.opts.schema) as Reply), ...r };
      const expected = /\n\{"expected": (\[.*?\]), "reads": READS\}\n/.exec(c.prompt)?.[1];
      if (scenario.selfCheck && reply?.reads && expected)
        reply = {
          ...reply,
          readCheck: checkReads({
            expected: JSON.parse(expected),
            reads: reply.reads,
          } as never) as ToolOutput,
        };
      if (!c.label.startsWith("decide ")) return reply;
      const a = deciderAppends(c.prompt, reply, () => `D${++entries}`);
      if (a.input?.entry.supersedes) superseded.add(a.input.entry.supersedes);
      return a.reply;
    },
  });
  const { out, error } = await rt.run<DesignResult>(SRC, args);
  return { rt, calls: rt.calls, out, error, args, src: SRC, U: args.units.letter, superseded };
}
