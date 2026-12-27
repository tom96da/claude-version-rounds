// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect } from "bun:test";
import path from "node:path";

import {
  declaredPhases,
  expectNone,
  mostAtOnce,
  nullsRetriedOnce,
  unconfirmed,
  wrongNonces,
} from "../support/checks.ts";
import type { Call, Reply } from "../support/runtime.ts";
import { readCheckInput } from "../support/runtime.ts";
import { dependentsOf } from "./support.ts";
import type { ImplementRun } from "./support.ts";

/** The role of a label's first word; a label of no role is a runner. */
const ROLE_OF: Record<string, string> = {
  recover: "recovery",
  impl: "implementer",
  review: "reviewer",
  audit: "reviewer",
  fix: "fixer",
  decide: "decider",
  consult: "decider",
  advise: "adviser",
  diagnose: "diagnoser",
  measure: "measurer",
  bench: "measurer",
  sync: "integrator",
  integrate: "integrator",
  discard: "recovery",
  leaveout: "recovery",
  restore: "recovery",
  commit: "committer",
  settle: "committer",
  fixup: "committer",
  specs: "committer",
};
/** The role file of the flow and the project rules file of each role. */
const OWN: Record<string, [string, string]> = {
  implementer: ["implementer", "implementer"],
  reviewer: ["reviewer", "reviewer"],
  wholeReviewer: ["whole-reviewer", "whole-reviewer"],
  fixer: ["fixer", "fixer"],
  decider: ["decider", "decider"],
  adviser: ["adviser", "adviser"],
  diagnoser: ["diagnoser", "review"],
  measurer: ["measurer", "measurer"],
  integrator: ["integrator", "integrator"],
  recovery: ["recovery", "recovery"],
  committer: ["committer", "committer"],
};
/** The role whose file a role reads before its own. */
const BEFORE: Record<string, string> = { fixer: "implementer", wholeReviewer: "reviewer" };
const PHASE_OF: Record<string, string> = {
  impl: "Implement",
  review: "Review",
  audit: "Review",
  fix: "Fix",
  checks: "Check",
  wait: "Check",
  diagnose: "Check",
  commit: "Commit",
  settle: "Commit",
  fixup: "Commit",
  specs: "Commit",
  consult: "Decide",
  decide: "Decide",
  measure: "Measure",
  advise: "Advise",
  advicelog: "Advise",
  recover: "Recover",
  discard: "Recover",
  leaveout: "Recover",
  restore: "Recover",
  decision: "Fix",
  sync: "Integrate",
  integrate: "Integrate",
  bench: "Measure",
  worktree: "Setup",
};
/** Sentences of the role files; a prompt carries task data only. */
const RULE_TEXTS = [
  "You decide nothing, edit no file",
  "a suppression (@ts-expect-error",
  "go on with the edits as they are",
  "leave the failing part out",
  "only for a fatal failure",
  "You always choose",
  "Quote the files and lines you rely on",
  "Write no file and run no git write command",
  "one agent answers every open question",
  "Set deviationClass",
  "positive only when",
  'Set "accepted"',
  "Skip a request that a",
  "A request that needs a real keyboard",
  "Change no other file",
  "You only measure",
  "Never stop a process that it did not start",
  "Keep only the scenarios that the change affects",
  "or medians.json is missing",
  "Do not take the claim on trust",
  "may pass for the wrong reason",
  "Never edit the lane worktree",
  "Return confirmed true only when",
  'Fill "change" in every case',
  "A PRODUCTION finding is one whose fix",
  "Anchors, used as written",
  'Give findings and suggestions apart in "kind"',
  "boundary needs a check",
  "A suppression (@ts-expect-error",
  "Look for the basis in this order",
  "Decide provisionally (provisional true",
  "You always decide. A decision that changes",
  "Make no new standard",
  "Design policy: standards and",
  "only the units that need its code are skipped",
  "Git rules: stage explicit paths",
  "Resolve every finding with exactly one resolution",
  '"Minor" is never a reason',
  "FIX means fix it, BACKLOG means",
  "Do not review commit messages",
  "Prove each new test is not vacuous",
  "IMPL-RULES",
  "no one's further word is needed",
  "do not hold the restore or the reset back",
  "or specs paths",
  "Change nothing else, make no commit",
  "This is the last resort",
  "A test that exists before the commit is not touched",
  "A failing step that is not a test",
  "Follow the NOTICE rule",
  "pinned at the head of the default branch",
  "For every cause make one finding",
  "make a finding only of a new failure",
  "a check that fails is 7 or 8",
  "It must equal",
  "set headMoved true",
  "A path outside them never blocks the commit",
  "keep it unless GIT.md requires another",
  "A conflict is resolved to the final text",
  "text wins where they differ in meaning",
  "Resolve a conflict to the final text",
  "put the result into the commit that you are picking",
  "stay in id order",
  "pick each from its own lane only",
  "staging only the paths of that entry",
  "cannot be folded: aim its fixup",
  "Fold procedure",
  "keep the backup branch and return ok false",
  "find the commit of the range",
  "When nothing is changed after the formatters",
  "git cherry-pick",
];
const LISTS = [
  "impossible",
  "judgments",
  "failures",
  "leftOutTests",
  "suppressions",
  "proposedStandards",
  "reportAfterwards",
  "bench",
  "skippedUnits",
  "skippedByDecision",
  "suggestions",
];

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const unitJson = (c: Call) =>
  JSON.parse(/<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(c.prompt)?.[1] ?? "{}");
/** The input of a step of step.mjs, as the prompt of its runner carries it. */
export const stepJson = (c: Call | undefined) =>
  JSON.parse(/<<'STEP_JSON'\n(.*)\nSTEP_JSON/s.exec(c?.prompt ?? "")?.[1] ?? "{}");
const sorted = (xs: string[]) => xs.every((x, i) => i === 0 || (xs[i - 1] ?? "") <= x);

/**
 * The commands the cleanup runs.
 *
 * @param run - the finished run
 * @returns the commands in their order
 */
export const cleanupCommands = (run: ImplementRun): string[] =>
  run.calls
    .filter((c) => c.label.startsWith("cleanup remove"))
    .flatMap((c) => stepJson(c).commands as string[]);

/** The report, the cleanup and the bench. */
function expectReport(run: ImplementRun, none: None): void {
  const { calls, out } = run;
  const pfx = run.args.project.runDirPrefix;
  none(
    "cleanupLiteral",
    cleanupCommands(run).filter(
      (c) =>
        /[*?]|<|\$/.test(c) ||
        (c.startsWith("rm ") && !new RegExp(`^rm -rf ${esc(pfx)}[^ ]+$`).test(c)) ||
        (/worktree remove/.test(c) && !c.includes(`--force ${pfx}`)),
    ),
  );
  // the bench only measures, one bench at a time
  expect(mostAtOnce(calls, (c) => c.label.startsWith("bench "))).toBeLessThanOrEqual(1);
  none(
    "benchFixesNothing",
    (out?.unresolved ?? []).filter((u) => /bench/.test(u.stage)).map((u) => u.stage),
  );
  none(
    "noIntegrationWorktree",
    calls
      .filter(
        (c) => /^(sync |worktree integration)/.test(c.label) || /wt\/integration/.test(c.prompt),
      )
      .map((c) => c.label),
  );
  const saves = calls
    .filter(
      (c) =>
        c.label.startsWith("discard ") ||
        (c.label.startsWith("leaveout ") && !c.label.endsWith("tests")),
    )
    .map((c) => /(rescued|left-out)\/([^ .]+)/.exec(c.prompt)?.[2] ?? "");
  none(
    "saveNamesUnique",
    saves.filter((s, i) => saves.indexOf(s) !== i),
  );
  none(
    "discardSavesAPatch",
    calls
      .filter((c) => c.label.startsWith("discard ") && !/rescued\/\S+\.patch/.test(c.prompt))
      .map((c) => c.label),
  );
  none(
    "noUserInAPrompt",
    calls.filter((c) => /\bthe user\b/.test(c.prompt)).map((c) => c.label),
  );
  none(
    "noBindingInAPrompt",
    calls.filter((c) => /\bbinding\b/i.test(c.prompt)).map((c) => c.label),
  );
  none(
    "listsExist",
    LISTS.filter((k) => !Array.isArray(out?.[k])),
  );
  expect(typeof out?.advice.count).toBe("number");
  none(
    "noGroups",
    ["deviationsByClass", "importantToConfirm", "provisionalDecisions"].filter(
      (k) => out && k in out,
    ),
  );
  // the refused operations and the recovery actions head the end report, then "impossible"
  expect(Object.keys(out ?? {}).slice(1, 4)).toEqual([
    "refusedOperations",
    "recovery",
    "impossible",
  ]);
  // every decision is in the judgment list with its entry
  expect(out?.judgments.length).toBe(run.appends);
  none(
    "judgmentsRecorded",
    (out?.judgments ?? [])
      .filter((j) => !/DECISIONS|none\.md D\d+$/.test(j.recorded))
      .map((j) => j.recorded),
  );
  none(
    "ledgerRunsTheChecker",
    calls
      .filter((c) => c.label.startsWith("ledger"))
      .filter(
        (c) =>
          !/\nnode \S+\/verify-basis\.mjs \S+ --append \S+ <<'BASIS_JSON'\n.*\nBASIS_JSON/s.test(
            c.prompt,
          ),
      )
      .map((c) => c.label),
  );
  none(
    "noImpossibleWithoutAClaim",
    (out?.impossible ?? []).map((x) => JSON.stringify(x)),
  );
  none(
    "noReadUnconfirmed",
    (out?.readUnconfirmed ?? []).map((x) => x.label),
  );
  none(
    "noStepWarnings",
    (out?.stepWarnings ?? []).map((x) => JSON.stringify(x)),
  );
  none(
    "noValveWithoutANeed",
    (out?.planWarnings ?? []).map((w) => w.warning).filter((w) => /over the limit/.test(w)),
  );
  none(
    "noRefusedRewind",
    (out?.refusedRewinds ?? []).map((x) => JSON.stringify(x)),
  );
  if (out?.final) expect(out.final.green).toBe(true);
  none(
    "cascadeHasASkip",
    (out?.cascade ?? [])
      .filter((c) => !out?.skippedByDecision.some((x) => x.unit === c.skipped))
      .map((c) => c.unit),
  );
}

/** What each agent is told to read, and where its reading is checked. */
function expectReading(run: ImplementRun, none: None): void {
  const { calls, args, table, dir, out } = run;
  const rules = path.dirname(path.resolve(args.root, args.rules.common[0] ?? ""));
  const keys = new Set([...table.units.map((u) => u.id), ...table.prs.map((p) => p.id), "whole"]);
  const keyOf = (w: string) => {
    let k = w;
    for (let p = ""; p !== k;) {
      p = k;
      k = k.replace(/-(o\d+|after-opus|c\d+|cend)$/, "");
    }
    return keys.has(k) ? k : null;
  };
  // the files that the reading check in a prompt expects
  const expectedOf = (prompt: string) =>
    (readCheckInput(prompt)?.expected ?? []).map((e) => e.file);
  const bad: string[] = [];
  for (const [i, c] of calls.entries()) {
    const [w0 = "", w1 = ""] = c.label.split(" ");
    // the tool of a settle or a fixup runs on a runner; only its fallback is a committer
    const runner =
      !ROLE_OF[w0] ||
      c.label === "commit list" ||
      ((w0 === "settle" || w0 === "fixup" || w0 === "commit") &&
        !/ by agent( retry)?$/.test(c.label));
    const checked = !!c.opts.schema?.properties?.["reads"];
    if (runner === checked) bad.push(`${c.label}: reads on the wrong agent`);
    if (!checked) continue;
    const role =
      w0 === "review" && / fable /.test(c.label) && w1 === "whole"
        ? "wholeReviewer"
        : (ROLE_OF[w0] ?? "");
    const [flowFile, ruleFile] = OWN[role] ?? ["", ""];
    const before = BEFORE[role];
    const need = [
      `${run.flow}/roles/common.md`,
      `${run.flow}/roles/${flowFile}.md`,
      `${rules}/${ruleFile}.md`,
      `${rules}/common.md`,
      run.goal,
      `${dir}/feedback/`,
      ...(before ? [`${run.flow}/roles/${before}.md`] : []),
    ];
    // the list the prompt tells to read, the list it asks "reads" to hold, and the checked list
    const told =
      /Read these files whole first, in this order: (.*?)\. The decision record is/.exec(
        c.prompt,
      )?.[1] ?? "";
    const held =
      /It holds at least the reading list of this prompt: (.*?)\. A script checks/.exec(
        c.prompt,
      )?.[1] ?? "";
    const lists: Array<[string, string]> = [
      ["told", told],
      ["held", held],
      ["expected", expectedOf(c.prompt).join(", ")],
    ];
    // the integrator and the recovery role search the record, which grows past what an agent can read
    if (role === "integrator" || role === "recovery") {
      const ledger = args.ledger ? path.resolve(args.root, args.ledger) : `${dir}/DECISIONS.md`;
      if (lists.some(([, list]) => list.includes(ledger))) bad.push(`${c.label}: reads the record`);
      if (!c.prompt.includes(`/search-record.mjs ${dir} --record ${ledger} <`))
        bad.push(`${c.label}: no search of the record`);
    }
    for (const [what, list] of lists) {
      const missing = need.filter((x) => !list.includes(x));
      if (missing.length || list.includes("<outDir>"))
        bad.push(`${c.label} (${what}): ${missing.join(", ")}`);
    }
    // the chapter of the unit's design, of the designs of a PR's units, or every one
    const fb = new RegExp(`${esc(dir)}/feedback/([^ ,]+)\\.md`).exec(c.prompt)?.[1] ?? "";
    const ids = table.prs.find((x) => x.id === fb)?.units ?? [fb];
    const units = table.units.filter((u) => ids.includes(u.id));
    const want = [
      ...new Set((units.length ? units : table.units).map((u) => run.chapters[u.design])),
    ];
    const named =
      /The chapters? of the goal file for this work: ((?:"(?:[^"\\]|\\.)*"(?:, )?)+)\./.exec(
        c.prompt,
      )?.[1] ?? "";
    if (named !== want.map((x) => JSON.stringify(x)).join(", "))
      bad.push(`${c.label}: chapter ${named}, want ${want.join(" | ")}`);
    const key = keyOf(w1);
    if (key) {
      if (!c.prompt.includes(`${dir}/feedback/${key}.md`))
        bad.push(`${c.label}: not the feedback copy of ${key}`);
      const cp = calls.findIndex((x) => x.label === `feedback ${key}`);
      if (
        cp < 0 ||
        cp > i ||
        stepJson(calls[cp]).from !== `${dir}/FEEDBACK.md` ||
        stepJson(calls[cp]).to !== `${dir}/feedback/${key}.md`
      )
        bad.push(`${c.label}: no feedback copy before it`);
    }
  }
  none("readingOfEveryAgent", bad);

  // a reply that asks is served first, so only the reply that continues has its reading recorded
  const asked = (r: Reply | null) =>
    !!r &&
    ((r.questions ?? []).length > 0 ||
      (r.adviceRequests ?? []).length > 0 ||
      r.outcome === "advice");
  const recorded = calls.filter(
    (c) => c.opts.schema?.properties?.["reads"] && c.reply && !asked(c.reply),
  );
  const labelsOf = (cs: Call[]) =>
    [...new Set(cs.map((c) => c.label.replace(/ retry$/, "")))].sort();
  const differs = (what: string, got: string[], want: string[]) =>
    JSON.stringify([...new Set(got)].sort()) === JSON.stringify(want)
      ? []
      : [`${what} ${got.join()}, want ${want.join()}`];
  none("readingRecorded", [
    ...differs(
      "readFailures",
      out?.readFailures.map((x) => x.label) ?? [],
      labelsOf(recorded.filter((c) => c.reply?.readCheck?.ok === false)),
    ),
    ...differs(
      "readUnconfirmed",
      (out?.readUnconfirmed ?? []).map((x) => x.label),
      labelsOf(recorded.filter(unconfirmed)),
    ),
  ]);
  none("nonceOfTheCall", wrongNonces(calls, args.nonce ?? ""));
  none(
    "noReadingAfterTheReply",
    calls.filter((c) => /^readcheck |reread$/.test(c.label)).map((c) => c.label),
  );
  none(
    "noRuleTextInAPrompt",
    RULE_TEXTS.filter((x) => calls.some((c) => c.prompt.includes(x))),
  );
}

/** The decision agent, the consultations and the adviser. */
function expectDecisions(run: ImplementRun, none: None, opts: Options): void {
  const { calls, out, dir } = run;
  const labels = calls.map((c) => c.label);
  const replies = [...calls].sort((a, b) => a.end - b.end);
  // a reply of the wrong form is asked once more as "<label> form", judged on its Fable answer
  const kindOf = (l: string) =>
    /^Question from \S+ \(([^)]+)\):/m.exec(calls.find((c) => c.label === l)?.prompt ?? "")?.[1];
  const badForm = (x: Reply | null, kind: string | undefined) =>
    !!x &&
    ["decided", "impossible"].includes(x.outcome ?? "") &&
    (((x.questionKind === "approval" || kind === "deviation") &&
      !["yes", "no"].includes(x.approval ?? "")) ||
      (x.questionKind === "method" && (x.options ?? []).length < 2));
  const form: string[] = [];
  for (const [i, x] of replies.entries()) {
    const m = /^decide (\S+) (\d)$/.exec(x.label);
    if (!m) continue;
    const later = replies.slice(i + 1);
    const fable = later.find(
      (y, k) =>
        y.label === `decide ${m[1]} ${m[2]} fable` &&
        later.slice(0, k).every((z) => !z.label.startsWith("decide ")),
    );
    const judged = fable?.reply ? fable : x;
    const has = replies.some((y) => y.label === `${x.label} form`);
    const bad = badForm(judged.reply, kindOf(x.label));
    if (bad !== has) form.push(`${x.label}: bad ${bad}, retried ${has}`);
  }
  none("formRetried", form);

  // a consultation without an answer, or one whose basis does not hold, is reported afterwards as
  // provisional; no other is
  const provisional = replies.filter(
    (x) =>
      x.label.startsWith("consult ") &&
      !x.label.endsWith(" retry") &&
      (opts.unverified ||
        (!x.reply && !replies.find((y) => y.label === `${x.label} retry`)?.reply)),
  ).length;
  const reported = (out?.reportAfterwards ?? []).filter(
    (x) => x.kind === "consultation" && x.reportAfterwards.join() === "provisional",
  ).length;
  none("consultationsReported", reported === provisional ? [] : [`${reported} for ${provisional}`]);

  // every call of the adviser is appended to ADVICE.md by a runner after it
  const advs = labels.filter((x) => x.startsWith("advise "));
  const logs = calls.filter((c) => c.label.startsWith("advicelog "));
  expect(logs.length).toBe(advs.length);
  none("adviceLogged", [
    ...logs.filter((c) => !c.prompt.includes(`${dir}/ADVICE.md`)).map((c) => c.label),
    ...advs.filter((a, k) => labels.indexOf(a) > labels.indexOf(logs[k]?.label ?? "")),
  ]);

  // the consultation of a skip of C-3 lists its dependents
  const c3 = calls.find((c) => c.label === "consult C-3");
  if (c3) {
    expect(c3.opts.schema?.properties?.["dependents"]).toBeDefined();
    expect(
      dependentsOf(c3.prompt)
        .map((d) => d.unit + (d.direct ? "!" : ""))
        .join(),
    ).toBe("C-4!,M-0,B-1,B-2,B-3,B-4,A-2,A-3,A-4");
  }
}

/** The guard, the checks of the project, the phases, the file lock and the order of lists. */
function expectRunners(run: ImplementRun, none: None): void {
  const { calls, out, args } = run;
  const labels = calls.map((c) => c.label);
  const base = (x: string) => x.replace(/ retry$/, "");
  const guarded = [
    ...new Set(
      labels.filter((x) => /^(recover|discard|leaveout|restore|sync|integrate) /.test(x)).map(base),
    ),
  ];
  none(
    "guardAfterRecovery",
    guarded.filter((x) => !labels.some((y, i) => y === `guard ${x}` && i > labels.indexOf(x))),
  );
  const recCalls = labels.filter(
    (x) => /^(recover|discard|leaveout|restore) /.test(x) && !x.endsWith(" retry"),
  );
  expect({
    recovery: out?.recovery.length,
    judgments: out?.judgments.filter((j) => j.kind === "recovery").length,
  }).toEqual({ recovery: recCalls.length, judgments: recCalls.length });
  expect(labels.indexOf("guard start")).toBeGreaterThanOrEqual(0);
  expect(labels.indexOf("guard start")).toBeLessThan(
    labels.findIndex((x) => x.startsWith("worktree ")),
  );

  const checks = `bash ${path.resolve(args.root, args.project.tools.checks)} `;
  none(
    "checksOfTheProject",
    calls
      .filter(
        (c) =>
          c.label.startsWith("checks ") &&
          (!String(stepJson(c).start).includes(checks) ||
            !/checks\.sh \S+ \S+ \S+ \S+$/.test(String(stepJson(c).start))),
      )
      .map((c) => c.label),
  );

  const phases = declaredPhases(run.src);
  const want = (l: string) =>
    l.startsWith("review whole fable ")
      ? "Whole review"
      : /^(settle|fixup|commit) /.test(l) && !/ by agent( retry)?$/.test(l)
        ? undefined
        : PHASE_OF[l.split(" ")[0] ?? ""];
  none(
    "phasesMatchRoles",
    calls
      .filter(
        (c) =>
          !phases.includes(c.opts.phase ?? "") ||
          (c.label !== "commit list" && want(c.label) && want(c.label) !== c.opts.phase),
      )
      .map((c) => `${c.label}: ${c.opts.phase}`),
  );
  // one lock holds every file a runner writes
  expect(
    mostAtOnce(calls, (c) => /^(feedback|notice|advicelog|plan) /.test(c.label)),
  ).toBeLessThanOrEqual(1);
  // the clean runs after every unit
  none(
    "cleanAfterEveryUnit",
    labels
      .filter((x) => /^record \S+$/.test(x))
      .map((x) => x.split(" ")[1] ?? "")
      .filter((u) => labels.lastIndexOf(`clean ${u}`) < labels.indexOf(`record ${u}`)),
  );
  // the lists that enter a prompt from the state of the run are sorted
  const order: string[] = [];
  for (const c of calls) {
    const e =
      /Decisions already taken in this run for \S+ \(when the question is the same one, give the same answer\): (\[.*?\])\n/.exec(
        c.prompt,
      )?.[1];
    if (e && !sorted((JSON.parse(e) as Array<{ question: string }>).map((x) => x.question)))
      order.push(`earlier: ${e}`);
    const a = /accepted \(never ask to undo them\): (\[.*?\])\n/.exec(c.prompt)?.[1];
    if (
      a &&
      !sorted(
        (JSON.parse(a) as Array<{ unit: string; what: string }>).map(
          (x) => `${x.unit}\u0000${x.what}`,
        ),
      )
    )
      order.push(`departures: ${a}`);
    const h = c.label.startsWith("history ")
      ? (unitJson(c) as { subjects?: string[] }).subjects
      : undefined;
    if (h && !sorted(h)) order.push(`subjects: ${h.join()}`);
  }
  none("listsSorted", order);
  const maxOpus = args.maxOpus ?? args.project.maxOpus ?? 2;
  expect(mostAtOnce(calls, (c) => c.model === "opus")).toBeLessThanOrEqual(maxOpus);
}

/** A check that a scenario may leave out, because its own test asserts what that scenario does. */
type None = (name: string, bad: string[]) => void;

/** The options of the checks of every run. */
export interface Options {
  /** The checks that this scenario asserts itself. */
  except?: string[];
  /** Every basis of the run failed its check, so every consultation is provisional. */
  unverified?: boolean;
}

/**
 * Every check that holds for each run of the implementation round.
 *
 * @param run - the finished run
 * @param opts - the checks left out and how the run was set up
 */
export function expectEveryImplementCheck(run: ImplementRun, opts: Options = {}): void {
  const none: None = (name, bad) => {
    if (!opts.except?.includes(name)) expectNone(name, bad);
  };
  expect(run.error).toBeNull();
  none("everyLabelMocked", run.rt.unmocked);
  none("noBranchThrew", run.rt.thunkErrors);
  none("everyNullRetried", nullsRetriedOnce(run.calls));
  expect(Array.isArray(run.out?.disk)).toBe(true);
  expectReport(run, none);
  expectReading(run, none);
  expectDecisions(run, none, opts);
  expectRunners(run, none);
}
