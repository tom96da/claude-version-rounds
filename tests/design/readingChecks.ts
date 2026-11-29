// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { declaredPhases, expectNone } from "../support/checks.ts";
import type { Call } from "../support/runtime.ts";
import { esc, facts, readsExpected } from "./facts.ts";
import type { DesignRun } from "./support.ts";

const ROLE_FILE: Record<string, string> = {
  unitsWriter: "units-writer",
  writer: "writer",
  decider: "decider",
  reviewer: "reviewer",
  wholeReviewer: "whole-reviewer",
  fixer: "fixer",
  measurer: "measurer",
  adviser: "adviser",
  reconciler: "reconciler",
};

/** The role whose files a call is told to read, from its label. */
function roleOf(label: string, U: string): string | null {
  if (new RegExp(`^(write ${U}|fix units\\.json \\d+)( retry| asked| reread)*$`).test(label))
    return "unitsWriter";
  const w = /^write (\w+) /.exec(label);
  if (w && w[1] !== U) return "writer";
  if (/^decide \S+ \d+/.test(label)) return "decider";
  if (/^review \w+ r\d+ (sonnet|opus)( retry| reread)?$/.test(label)) return "reviewer";
  if (/^(whole review fable|review \w+ r\d+ fable)( retry| reread)?$/.test(label))
    return "wholeReviewer";
  if (
    /^(fix [A-Z] r\d+( classify| decisions)?( asked)?|apply measure \w+ g\d+)( reread)?$/.test(
      label,
    )
  )
    return "fixer";
  if (/^(measure [A-Z] (g\d+|decide\d+)|handout)( reread)?$/.test(label)) return "measurer";
  if (/^ask [A-Z] \d+( reread)?$/.test(label)) return "adviser";
  if (/^reconcile( reread)?$/.test(label)) return "reconciler";
  return null;
}

/** The phase that the role of a label runs in. */
function phaseOf(label: string): string | null {
  if (label.startsWith("fix units.json")) return "Units";
  if (label.startsWith("fix ") || label.startsWith("apply measure ")) return "Fix";
  if (label.startsWith("ask ") || label.startsWith("advicelog ")) return "Advise";
  if (/^(decide |ledger )/.test(label)) return "Decide";
  if (/^(whole review fable|review \w+ r5 fable)/.test(label)) return "Whole review";
  if (label.startsWith("review ")) return "Review";
  if (/^(measure |handout)/.test(label)) return "Measure";
  return null;
}

/** What each agent is told to read, and how its reading is checked. */
function expectTold(run: DesignRun): void {
  const { calls, args } = run;
  const { at } = facts(run);

  // every agent of a design names its feedback copy, made at the start of each round of the design
  const feedback: string[] = [];
  for (const c of calls) {
    const m = /^(?:write|review|fix|apply measure|measure|decide|ask) ([A-Z])\b/.exec(c.label);
    const key = m ? m[1] : /^(reconcile|whole review fable)\b/.test(c.label) ? "whole" : null;
    if (key && !c.prompt.includes(`/feedback/${key}.md`))
      feedback.push(`${c.label} reads no feedback/${key}.md`);
    const r = /^review ([A-Z]) r\d+ \S+$/.exec(c.label);
    if (!r) continue;
    const before = calls.filter((k) => k.i < c.i);
    const lastReview = before
      .filter((k) => new RegExp(`^review ${r[1]} r\\d+ \\S+$`).test(k.label))
      .at(-1);
    if (!before.some((k) => k.label === `feedback ${r[1]}` && k.i > (lastReview?.i ?? 0)))
      feedback.push(`${c.label} without a feedback copy of its round`);
  }
  expectNone("feedbackRead", feedback);

  // a writer, a decision agent and the other roles are told their role rules and the project rules
  const roles: string[] = [];
  const flow = esc(at(args.flowDir));
  for (const c of calls) {
    const role = roleOf(c.label, run.U);
    if (!role || !c.prompt) continue;
    const own = args.rules.roles[role] ?? [];
    const project = at(own[0] ?? "");
    const tail = own.length
      ? `, then the project rules of your role: [^\\n]*${esc(project)}`
      : args.rules.common.length
        ? ", then the project rules of your role: "
        : "\\.";
    for (const f of args.rules.common.map(at))
      if (!new RegExp(`your role: [^\\n]*${esc(f)}`).test(c.prompt))
        roles.push(`${c.label}: the prompt does not name ${f}`);
    if (
      !new RegExp(
        `Read ${flow}/roles/common\\.md and ${flow}/roles/${ROLE_FILE[role]}\\.md whole${tail}`,
      ).test(c.prompt)
    )
      roles.push(`${c.label}: the prompt does not name the role rules and ${project}`);
  }
  expectNone("rolesGiven", roles);

  const phases = declaredPhases(run.src);
  const phase: string[] = [];
  for (const c of calls) {
    if (c.phase && !phases.includes(c.phase))
      phase.push(`${c.label}: phase ${c.phase} is not in meta.phases`);
    const w = phaseOf(c.label);
    if (w && c.phase && c.phase !== w) phase.push(`${c.label}: phase ${c.phase}, want ${w}`);
  }
  expectNone("phasesMatchRoles", phase);

  // a writer, fixer, reviewer and decision agent of a design are told the goal file and its chapter
  const goal: string[] = [];
  for (const c of calls) {
    const m = /^(write|fix|review|decide) (\w+)\b/.exec(c.label);
    if (!m || !c.prompt) continue;
    const ch = args.designs.find((d) => d.letter === m[2])?.chapter;
    if (!new RegExp(`goal[^\\n]*${esc(at(args.goal))}`).test(c.prompt))
      goal.push(`${c.label}: the prompt does not say that ${at(args.goal)} is the goal`);
    if (
      ch &&
      !c.prompt.includes(`The chapter of this design is "${ch}"`) &&
      !c.label.startsWith("review whole")
    )
      goal.push(`${c.label}: the prompt does not name the chapter "${ch}"`);
  }
  expectNone("goalGiven", goal);

  expectNone(
    "toolsFromToolsDir",
    calls
      .filter(
        (c) =>
          c.label.startsWith("readcheck ") &&
          !c.prompt.includes(`node ${at(args.toolsDir)}/check-reads.mjs ${args.root} <<`),
      )
      .map((c) => c.label),
  );

  // no prompt names a rules file of the version, and no reading check expects one
  const rulesFile = `${at(args.outDir)}/RULES.md`;
  const version: string[] = [];
  for (const c of calls) {
    // a reread prompt quotes the reasons of the failed check, which name what the reply listed
    const own = c.prompt.split("\nYour last reply failed the reading check")[0] ?? "";
    if (/rules file of the (round|version)/.test(own))
      version.push(`${c.label}: names a rules file of the round`);
    const expected = c.label.startsWith("readcheck ") ? readsExpected(c.prompt) : [];
    if (
      expected.some((e) => e.file === rulesFile) ||
      (!/^(readcheck|ledger) /.test(c.label) && own.includes(rulesFile))
    )
      version.push(`${c.label}: names ${rulesFile}`);
  }
  expectNone("noVersionRulesFile", version);
}

/** Each reply is read-checked once, and a failed check is reread once. */
function expectChecked(run: DesignRun): void {
  const { calls, out } = run;
  const { letter } = facts(run);

  // a reply that fails the reading check gets one "<label> reread"; a second failure is recorded
  const reread: string[] = [];
  for (const rc of calls.filter((c) => c.label.startsWith("readcheck ") && c.reply?.ok === false)) {
    const src = calls
      .filter(
        (k) =>
          k.reply?.reads?.length &&
          k.end < rc.start &&
          rc.prompt.includes(JSON.stringify(k.reply.reads)),
      )
      .at(-1);
    if (!src) continue;
    const base = src.label.replace(/ reread$/, "");
    const rr = calls.filter((k) => k.label === `${base} reread`);
    if (rr.length !== 1) reread.push(`${base}: ${rr.length} reread calls`);
    if (
      src.label.endsWith(" reread") &&
      !out?.designs
        ?.find((d) => d.letter === letter(base))
        ?.readFailures?.some((f) => f.label === base)
    )
      reread.push(`${base}: second failure not recorded`);
  }
  if (calls.some((c) => c.label.endsWith(" reread reread"))) reread.push("a second reread");
  expectNone("rereadOnce", reread);

  // each reply of a writer, fixer, reviewer, decision agent and the like is followed by a reading
  // check; a reply that asks the adviser is not, the reply that continues with the advice is
  const designerCall = (c: Call) =>
    /^(write|fix|apply measure) /.test(c.label) && !c.label.startsWith("fix units.json");
  const asksAdviser = (c: Call) =>
    (c.reply?.asks?.length && /^(write|fix|apply measure) /.test(c.label)) ||
    c.reply?.outcome === "advice";
  const checks =
    calls.filter((c) => c.label.startsWith("readcheck ") && !c.label.endsWith(" retry")).length +
    calls.filter((c) => c.reply?.readCheck).length;
  const replies = calls.filter(
    (c) =>
      c.reply &&
      !asksAdviser(c) &&
      (designerCall(c) ||
        /^(review|whole review) /.test(c.label) ||
        c.label.startsWith("fix units.json") ||
        /^decide \S+ \d+( round\d)?( fable| form)?( reread)?( retry)?$/.test(c.label) ||
        /^(measure [A-Z] (g\d+|decide\d+)|handout)( reread)?( retry)?$/.test(c.label) ||
        /^ask [A-Z] \d+( reread)?( retry)?$/.test(c.label) ||
        /^reconcile( reread)?( retry)?$/.test(c.label)),
  ).length;
  expectNone(
    "everyReplyReadChecked",
    checks === replies ? [] : [`${checks} checks for ${replies} replies`],
  );

  // a reading check whose retry gives no answer goes to readUnchecked, and its reply is not reread
  const unchecked: string[] = [];
  const dead: Record<string, number> = {};
  for (const c of calls.filter(
    (k) => k.label.startsWith("readcheck ") && !k.label.endsWith(" retry") && k.reply === null,
  ))
    if (calls.find((k) => k.label === `${c.label} retry`)?.reply === null) {
      const x = letter(c.label.slice("readcheck ".length)) ?? "";
      dead[x] = (dead[x] ?? 0) + 1;
    }
  for (const d of out?.designs ?? []) {
    const n = (d.readUnchecked ?? []).length;
    if (n !== (dead[d.letter] ?? 0))
      unchecked.push(`${d.letter}: ${n} unchecked for ${dead[d.letter] ?? 0} dead checks`);
    for (const l of d.readUnchecked ?? [])
      if (calls.some((k) => k.label === `${l} reread`)) unchecked.push(`${l} reread`);
  }
  expectNone("uncheckedReadsReported", unchecked);
}

/** The units writer, the skip flags and the warnings of units.json. */
function expectUnits(run: DesignRun): void {
  const { calls, out, args } = run;
  const { at, letter } = facts(run);

  // the units writer's prompts give the shape of units.json and carry no rule of its role; its
  // reading list holds its role rules
  const units: string[] = [];
  for (const c of calls.filter((k) =>
    new RegExp(`^(write ${run.U}|fix units\\.json \\d+)$`).test(k.label),
  )) {
    if (!c.prompt.includes('"branch": "<name>'))
      units.push(`${c.label}: the shape has no unit field "branch"`);
    for (const rule of ["PR cut (owner rule)", "100 distinct paths", "Follow RULES.md"])
      if (c.prompt.includes(rule)) units.push(`${c.label}: carries "${rule}"`);
    if (!c.reply) continue;
    const rc = calls.find((k) => k.label === `readcheck ${c.label}` && k.start > c.end);
    const exp = (
      rc ? readsExpected(rc.prompt) : c.reply.readCheck ? readsExpected(c.prompt) : []
    ).map((e) => e.file);
    for (const f of [
      `${at(args.flowDir)}/roles/units-writer.md`,
      ...(args.rules.roles["unitsWriter"] ?? []).map(at),
      at(args.goal),
    ])
      if (!exp.includes(f)) units.push(`${c.label}: the reading check does not expect ${f}`);
  }
  if (!calls.some((k) => k.label === `write ${run.U}`)) units.push(`no write ${run.U}`);
  expectNone("unitsPromptTaskOnly", units);

  // skipWrite calls no writer of the designs and still reviews each from round 1; skipMeasure makes
  // no measure call, no apply of a measurement and no handout
  const skip: string[] = [];
  if (args.skipWrite) {
    for (const c of calls)
      if (c.label.startsWith("write ") && letter(c.label) !== run.U)
        skip.push(`${c.label} under skipWrite`);
    for (const d of args.designs)
      if (!calls.some((c) => c.label === `review ${d.letter} r1 sonnet`))
        skip.push(`${d.letter} has no round 1`);
  }
  if (args.skipMeasure)
    for (const c of calls)
      if (/^(measure |apply measure |handout)/.test(c.label))
        skip.push(`${c.label} under skipMeasure`);
  expectNone("skipFlags", skip);

  // more than 10 shared-file warnings are grouped by file with their counts
  const warnings: string[] = [];
  const uc = calls.filter((c) => c.label.startsWith("check units.json ")).at(-1)?.reply;
  const shared = (uc?.warnings ?? []).filter((w) =>
    /^\S+ and \S+ both touch the shared file .+$/.test(w),
  );
  if (out?.unitsJson && uc) {
    if (JSON.stringify(out.unitsJson.warnings) !== JSON.stringify(uc.warnings))
      warnings.push("warnings changed");
    if (shared.length > 10) {
      const g = out.unitsJson.warningsByFile ?? [];
      if (g.reduce((a, e) => a + e.count, 0) !== shared.length)
        warnings.push("counts do not add up");
      for (const e of g)
        if (shared.filter((w) => w.endsWith(` ${e.file}`)).length !== e.count)
          warnings.push(`${e.file} count ${e.count}`);
    } else if (out.unitsJson.warningsByFile) warnings.push("grouped with 10 or fewer warnings");
  }
  expectNone("warningsByFile", warnings);
}

/**
 * The checks of the prompts, the reading checks and the units writer for every run.
 *
 * @param run - the finished run
 */
export function expectReading(run: DesignRun): void {
  expectTold(run);
  expectChecked(run);
  expectUnits(run);
}
