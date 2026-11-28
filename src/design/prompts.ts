// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendText } from "../core/ledger.ts";
import {
  DECIDER_RULES,
  DIR,
  FIXER_RULES,
  FLOW,
  GOAL,
  LEDGER,
  MEASURER_RULES,
  REPO,
  REVIEWER_RULES,
  SKIP_MEASURE,
  U,
  UNITS_RULES,
  WHOLE_RULES,
  WRITER_RULES,
  chapterText,
  environmentsText,
} from "./config.ts";
import { args } from "./input.ts";
import type { DesignSpec } from "./input.ts";
import { LEDGER_PLACE } from "./ledger.ts";
import { live } from "./state.ts";
import type { DesignQuestion, Finding, RoutedFinding } from "./state.ts";

export const UNITS_HEAD = `Work in ${REPO}. You are the units writer of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/units-writer.md whole, then the project rules of your role: ${UNITS_RULES.join(", ")}.
${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.`;
export const unitsReads = (...files: string[]) =>
  [`${FLOW}/roles/common.md`, `${FLOW}/roles/units-writer.md`, ...UNITS_RULES, GOAL, ...files].map(
    (file) => ({ file }),
  );

/**
 * The definition of a finding and the score anchors are in the project rules of the reviewers. A
 * round may replace them with designs.json `criteria` (for a round whose designs are tests).
 */
export const CRITERIA_TEXT =
  typeof args.criteria === "string" && args.criteria.trim()
    ? `For this round the definition of a finding and the score anchors of the project rules are replaced by this text: ${args.criteria}`
    : "";

export const writerPrompt = (
  d: DesignSpec,
) => `Work in ${REPO}. You are the writer of ${DIR}/${d.file} (letter ${d.letter}). Scope: ${d.scope}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/writer.md whole, then the project rules of your role: ${WRITER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Final reply: the schema.`;

/**
 * The table that the script of the implementation round reads. It holds the same units as the units
 * file. The prompt gives its shape only; what the units writer decides is in roles/units-writer.md
 * and its project rules.
 */
export const UNITS_JSON = `${DIR}/units.json`;
export const UNITS_JSON_SPEC = `${UNITS_JSON} is the copy of the units file for the script of the implementation round. It holds exactly the units of ${DIR}/${args.units.file} and is changed together with it. Its shape:
{ "version": "<version>", "sharedFiles": ["paths that two units that can run at the same time edit"],
  "prs": [ { "id": "PR1", "branch": "feature/<what>", "units": ["A-1", "A-2"], "overLimit": "the reason (only for a PR over the limit)" } ],
  "units": [ { "id": "A-1", "design": "${DIR}/A-x.md", "section": "4", "model": "sonnet" or "haiku", "lane": "WA", "branch": "<name> (optional: a fork branch inside the lane)", "needs": ["ids whose code this unit needs"], "after": ["ids that should finish first without a code need (optional)"], "kind": "commit" or "measure" or "task", "title": "the commit title", "files": ["every path the unit touches"], "checks": ["commands that belong to the unit alone"], "measureRequests": ["ids answered before the unit starts"] } ] }
"design" is the path of the design file and "section" the section number to read, never the text of the design. Units of one lane run in the order of the list. The units of one "branch" name in a lane form a chain beside the lane; the first unit whose "needs" names a unit of the branch is the join. The check is: node ${REPO}/${args.toolsDir}/check-units.mjs ${UNITS_JSON} (it prints {ok, errors, warnings}).`;
export const designFiles = () =>
  live()
    .filter((s) => s.letter !== U)
    .map((s) => `${DIR}/${s.file}`);
export const unitsPrompt = (d: DesignSpec, unrouted: unknown[]) => `${UNITS_HEAD}
You write ${DIR}/${d.file} (letter ${d.letter}): ${d.scope}. The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} The design files of the round: ${designFiles().join(", ")}. The units file of the previous version is the model of the layout.
${UNITS_JSON_SPEC}
${unrouted.length ? `The reviews before you named the units in these findings; take them into account: ${JSON.stringify(unrouted)}` : ""}
Create only ${DIR}/${d.file} and ${UNITS_JSON}.
Final reply: the schema (measurement requests 0).`;

export const reviewPrompt = (
  d: DesignSpec,
  round: number,
  model: string,
  previous: RoutedFinding[],
) => `Work in ${REPO}. You review ${DIR}/${d.file} (letter ${d.letter}), round ${round}, as a ${model} reviewer.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/reviewer.md whole, then the project rules of your role: ${REVIEWER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.${d.letter === U ? ` Also read ${UNITS_JSON} and check that it holds the same units, lanes, needs, titles and files as the units file, and run \`node ${REPO}/${args.toolsDir}/check-units.mjs ${UNITS_JSON}\`.` : ""}
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${DIR}/reviews/round-${round}-${d.letter}.md.
Final reply: the schema (report path, production, other, previous, unmeasured).`;

export const wholePrompt = (
  files: string,
  report: string,
  previous: RoutedFinding[],
) => `Work in ${REPO}. You review the whole version design set once: ${files} of ${DIR}, and 00-PLAN.md.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/whole-reviewer.md whole, then the project rules of your role: ${WHOLE_RULES.join(", ")}.
The goal of the round is in ${GOAL}. ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${report}.
Final reply: the schema.`;

export const fixPrompt = (
  d: DesignSpec,
  reports: string[],
  findings: Finding[],
) => `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: after a review. Read the design and ${reports.join(", ")} whole.
The findings your design must answer, with their ids: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;

export const classifyPrompt = (
  d: DesignSpec,
  reports: string[],
  findings: { id: string }[],
) => `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: when your reply left findings without a resolution. Read the design and ${reports.join(", ")} whole.
Your last reply gave no resolution for these findings: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;

export const decidePrompt = (
  q: DesignQuestion,
  extra: string,
  earlier: { question: string; decision: string }[],
) => `Work in ${REPO}. You are the decision agent of the design round of ${args.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/decider.md whole, then the project rules of your role: ${DECIDER_RULES.join(", ")}.
The files of this version are ${DIR}/00-PLAN.md, the design files of ${DIR} and the decision record ${LEDGER}. ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Question from design ${q.letter} (${q.kind}): ${q.question}
The goal of the round is in ${GOAL}: read it whole.${chapterText(q.letter)}
${q.context ? "Context: " + q.context : ""}
${earlier.length ? "Decisions already taken for design " + q.letter + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${extra || ""}
${SKIP_MEASURE ? "Measuring is off in this run, so a request for a measurement is answered without the result and you decide provisionally." : "A request for a measurement is run now and you are asked again with the result."} Name the kind of the question in "questionKind".
${appendText(LEDGER_PLACE, `design ${q.letter} (${q.kind})`, q.question).slice(1)}
Final reply: the schema.`;

export const applyPrompt = (
  d: DesignSpec,
  items: unknown[],
) => `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: decisions of the decision agent. Read the design and ${LEDGER} whole.
The decisions, each with its id: ${JSON.stringify(items)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;

export const measurerHead = `Work in ${REPO}. You are the measurer of the round.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/measurer.md whole, then the project rules of your role: ${MEASURER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.`;
export const measurerReads = [
  `${FLOW}/roles/common.md`,
  `${FLOW}/roles/measurer.md`,
  ...MEASURER_RULES,
  GOAL,
].map((file) => ({ file }));
export const measurePrompt = (d: DesignSpec, tag: string) => `${measurerHead}
Case: a measurement pass for design ${d.letter}. Its requests are in ${DIR}/measure-requests-${d.letter}.md. Write the answers to ${DIR}/measure-results-${tag}-${d.letter}.md.${environmentsText}
Final reply: the schema.`;

export const applyMeasurePrompt = (
  d: DesignSpec,
  file: string,
) => `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${args.decisions || "The decisions of " + DIR + "/00-PLAN.md"} are FINAL.
Case: measured results. Read the design and ${file} whole.
Final reply: the schema.`;
/** The findings of the reviews before, for a reviewer to give each a state. */
export const previousText = (previous: RoutedFinding[]) =>
  previous.length
    ? `Findings of the reviews before, with the resolution of the fixer and its evidence (resolutionEvidence): ${JSON.stringify(previous)}
Return the state of every one of them in "previous" (see "Findings before" in the rules of your role).`
    : "";
