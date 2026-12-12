// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendLedger, askLoop, call, copyFor, oneFile, run, searchText } from "#core";
import type { FromSchema } from "#core";

import { baselineText, benchAfterFold, benchMeasure } from "./bench.ts";
import { checkLoop } from "./checks.ts";
import type { Step } from "./checks.ts";
import {
  DIR,
  ENV,
  MAX_HALT_CONTINUES,
  MAX_REPAIRS,
  MAX_RESTARTS,
  OUT,
  P,
  RECOVERY_MODEL,
  REPO,
  ROOT,
  STALL_ROUNDS,
  FLOW,
  TOOL,
  TRAILER,
  TOOLS,
  UNIT_CHECK_ROUNDS,
} from "./config.ts";
import type { Consulted } from "./consult.ts";
import { decide, measurePrompt } from "./decide.ts";
import { foldText, serveAsks, settle } from "./fix.ts";
import { benchExec, heavy } from "./heavy.ts";
import { args } from "./input.ts";
import type { Unit } from "./input.ts";
import { coveredOf, fetchLine, joinBranches, specNotes } from "./integrate.ts";
import { lastChance, lineChecks } from "./line.ts";
import { dependentsOf, lineOf, targetOf, wtOf } from "./plan.ts";
import { notices, readList, readingText } from "./reading.ts";
import {
  guard,
  leaveOutPart,
  logRecovery,
  recoverUntil,
  rescue,
  restoreSaved,
  twoFailures,
  consultAndCarry,
} from "./recovery.ts";
import { reviewStage } from "./review.ts";
import { unitCommit } from "./runner.ts";
import {
  AUDIT_SCHEMA,
  COMMIT_SCHEMA,
  GIT_SCHEMA,
  IMPL_SCHEMA,
  LEAVEOUT_SCHEMA,
  MEASURE_SCHEMA,
  SHA_SCHEMA,
  UNIT_CHOICES,
  isSha,
} from "./schemas.ts";
import {
  records,
  report,
  setDone,
  audits,
  judged,
  slug,
  restoreOf,
  repairs,
  rewound,
  unitsOf,
} from "./state.ts";
import type { UnitRecord } from "./state.ts";

/**
 * The units that the implementer of a unit builds in a row: the unit and the units of its batch
 * after it that have no commit yet, or the unit alone.
 *
 * @param u - the unit that starts
 * @returns the units, the first one is u
 */
export function batchOf(u: Unit): Unit[] {
  if (!u.batch) return [u];
  const inRow = unitsOf(u.lane).filter((v) => v.batch === u.batch);
  return inRow
    .slice(inRow.findIndex((v) => v.id === u.id))
    .filter((v) => !(args.done?.[v.id] && !args.done[v.id].at));
}

/**
 * The trailer of the model that writes the content of a unit.
 *
 * @param u - the unit
 * @returns the trailer line
 */
function modelTrailer(u: Unit) {
  return (P.trailer ?? "Co-Authored-By: {model} <noreply@anthropic.com>").replace(
    "{model}",
    TRAILER[u.model] || TRAILER.sonnet,
  );
}

/**
 * What an implementer of a batch is told besides the unit: the commits in order and the command
 * that makes each one.
 *
 * @param members - the units of the batch
 * @param wt - the worktree
 * @param tools - the directory of the tools
 * @param trailer - the trailer of the model
 * @returns the text, starting with a line break
 */
function batchText(members: Unit[], wt: string, tools: string, trailer: string) {
  const list = members.map((m) => ({
    unit: m.id,
    title: m.title,
    files: m.files,
    checks: m.checks,
  }));
  return `
This is a batch of ${members.length} commits that you build one after the other, in this order: ${JSON.stringify(list)}. For each: build it, run its checks, then make its commit with this command, the only git write command you may run:
node ${tools}/unit-commit.mjs commit ${wt} <<'UNIT_JSON'
{"unit":"<its id>","parent":"<the output of git rev-parse HEAD before this commit>","message":"<its commit message: its planned title, unless the message rules that you read require another, then the body by those rules>","trailers":[${JSON.stringify(trailer)}],"changed":["<every path that you changed for this commit>"],"outside":["<the paths outside its files, whose reasons go to outsideFiles>"]}
UNIT_JSON
It prints one JSON line. When "ok" is false, read "errors", remove the cause (report a path that you changed in "changed", or undo a change that does not belong to this commit) and run it again. A commit holds the changes of its unit only. Put the paths of all the commits in "changedPaths", every path outside the files of a unit in "outsideFiles" with its reason, and leave "message" empty: the messages are in the commits.`;
}

/** The reply of an implementer. */
type ImplReply = FromSchema<typeof IMPL_SCHEMA>;
/** The reply of a committer. */
type CommitReply = FromSchema<typeof COMMIT_SCHEMA>;

/** How a unit ended: its record, a rewind for the lane, or a plan change that restarts it. */
export type UnitOutcome = UnitRecord & {
  /** The answer that asks the lane to go back. */
  rewind?: Consulted;
  /** The plan change after which the unit runs again where the plan puts it. */
  replanned?: string;
};

/** How a unit goes on after a unit it depends on was skipped. */
interface CascadeEntry {
  /** The skipped unit. */
  from: string;
  /** Continue, defer or skip. */
  way: string;
  /** The units skipped or deferred with it. */
  group: Set<string>;
  /** It was deferred behind a named unit. */
  placed: boolean;
}

/** The measurement of each request set, started once and shared by the units that ask for it. */
export const measured: Record<string, Promise<FromSchema<typeof MEASURE_SCHEMA> | null>> = {};

/**
 * How each unit goes on after a unit it depends on was skipped, by unit. Every one that may still
 * run gets its skip notice.
 */
export const cascade: Record<string, CascadeEntry[]> = {};

export function commitPrompt(
  u: Unit,
  lane: string,
  headBefore: string,
  impl: ImplReply,
  hint = "",
) {
  return `Work in the worktree ${wtOf(lane)} (branch lane/${args.version}/${lane}). You are the committer of unit ${u.id}. The implementer of the unit has finished and ran no git command.
${readingText(readList("committer", u.id), u.id)} The model that wrote the content is ${TRAILER[u.model] || TRAILER.sonnet}.
The head before the unit: ${headBefore}. The planned title: "${u.title}". The files that the unit expects: ${JSON.stringify(u.files)}. The paths that the implementer reports as changed: ${JSON.stringify(impl.changedPaths)}. The outside paths that it declared, with their reasons: ${JSON.stringify(impl.outsideFiles)}.
End the message of the unit's commit with the trailer line \`Round-Unit: ${u.id}\`, with the other trailers.${impl.message ? `\nThe implementer wrote this message: ${JSON.stringify(impl.message)}. Keep it unless the message rules require another.` : ""}${hint ? `\nThe tool that makes the plain commits could not make this one: ${hint}` : ""}
Final reply: ok, the sha, the full message, headMoved, deviations (the declared outside paths with their reasons), undeclared, a note.`;
}

/**
 * An implementer that says "no change is needed" is audited by Opus, who may edit and run in a
 * throwaway worktree of its own.
 */
export function auditPrompt(u: Unit, lane: string, impl: ImplReply, n: number) {
  return `Work in ${REPO}. You audit the claim of an implementer that unit ${u.id} of ${args.version} needs no change.
${readingText(readList("reviewer", u.id), u.id)}
Your throwaway worktree: make it with \`bash ${FLOW}/mkwt.sh ${REPO} ${ROOT} ${TOOL.worktreeSetup} ${args.version} audit-${u.id}-${n} lane/${args.version}/${lane}\` (a copy of the lane at its head; it is ${ROOT}/wt/audit-${u.id}-${n}). The lane worktree is ${wtOf(lane)}. ${ENV(`${ROOT}/target-audit-${u.id}-${n}`)}.
Read the design ${u.design} section ${u.section} and the unit ${JSON.stringify(u)}. The claim of the implementer: ${JSON.stringify({ reason: impl.noChangeReason || "", report: impl.report })}.
The results file: ${DIR}/measure-results-audit-${u.id}-${n}.md.
Final reply: the schema.`;
}

export function leaveOutTestsPrompt(u: Unit, lane: string, parent: string, red: Step[]) {
  return `Work in the worktree ${wtOf(lane)}. You are the recovery agent of unit ${u.id} of ${args.version}. ${readingText(readList("recovery", u.id), u.id)}${searchText(DIR)}
Event: a new test that stays red. The whole-repo checks of the unit stay red after the fix rounds: ${JSON.stringify(red)}. The logs are ${OUT}/${u.id}-c*.log. The commit of the unit: git diff ${parent}..HEAD. The patch of a test left out: ${DIR}/failing-tests/${u.id}.patch, the note of its cause: ${DIR}/failing-tests/${u.id}.md.
${foldText({ base: parent, backupTag: lane.replace(/[^A-Za-z0-9-]+/g, "-") })}
Final reply: ok, a note, the patch path ("" when nothing was left out), leftOut (test, cause) and existing (test, step).`;
}

/**
 * Carries out the ways of the dependents of a skipped unit and writes their skip notices.
 *
 * @param u - the skipped unit
 * @param c - the answer of the consultation, with the way of each dependent
 * @param saved - where the edits of the skipped unit are saved
 */
export async function applyCascade(u: Unit, c: Consulted, saved: string) {
  const ds = c.dependents || [];
  const group = new Set(ds.filter((x) => x.way !== "continue").map((x) => x.unit));
  for (const x of ds) {
    let notice = "";
    if (x.way !== "skip") {
      const file = `${DIR}/rescued/${x.unit}-notice.md`;
      const cites = (c.citations || [])
        .map((q) => `${q.file}${q.line ? ":" + q.line : ""} "${q.quote}"`)
        .join("; ");
      const text = [
        `## ${u.id} (${u.title}) was skipped`,
        "",
        `- Reason: ${c.reason}`,
        `- Basis: ${c.basis}${cites ? " (" + cites + ")" : ""}`,
        `- Missing edits: ${x.missing}`,
        `- Where they are saved: ${saved}`,
        `- How to go on: ${x.instead}`,
        "",
      ].join("\n");
      const w = await oneFile(() =>
        run(
          "haiku",
          `Work in ${REPO}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${DIR}/rescued && cat >> ${file} <<'NOTICE_MD'
${text}
NOTICE_MD`,
          { label: `notice ${x.unit}`, role: "runner", phase: "Implement", schema: GIT_SCHEMA },
        ),
      );
      if (w && w.ok) notice = notices[x.unit] = file;
      else
        report.unresolved.push({
          stage: x.unit,
          id: "(skip notice)",
          content: "",
          reason: `the skip notice ${file} was not written: ${w ? w.note : "no answer"}`,
        });
    }
    (cascade[x.unit] = cascade[x.unit] || []).push({
      from: u.id,
      way: x.way,
      group,
      placed: !!x.placed,
    });
    report.cascade.push({
      skipped: u.id,
      unit: x.unit,
      direct: x.direct,
      way: x.way,
      missing: x.missing || "",
      instead: x.instead || "",
      notice,
      ...(x.placed ? { after: x.after } : {}),
      ...(x.by ? { by: x.by } : {}),
    });
  }
}

/**
 * Has Opus audit the claim of an implementer that its unit needs no change.
 *
 * @param u - the unit
 * @param lane - its lane
 * @param impl - the reply of the implementer
 * @param n - the number of the audit
 * @returns the reply of the auditor, or null when it gave none
 */
export function auditNoChange(u: Unit, lane: string, impl: ImplReply, n: number) {
  audits.add(`audit-${u.id}-${n}`);
  return heavy(() =>
    call("opus", auditPrompt(u, lane, impl, n), {
      label: `audit ${u.id} ${n}`,
      role: "reviewer",
      exec: true,
      schema: AUDIT_SCHEMA,
      reads: readList("reviewer", u.id),
      scope: u.id,
    }),
  );
}

/**
 * Runs one unit from its implementer to its recorded commit.
 *
 * @param u - the unit
 * @returns how the unit ended
 */
export async function runUnit(u: Unit): Promise<UnitOutcome> {
  const lane = u.lane;
  // the worktree of the unit, the lane worktree or the child worktree of its fork branch
  const line = lineOf(u);
  // the units that one implementer builds in a row, commit after commit; the first one is u
  const members = batchOf(u);
  const batch = members.length > 1;
  // the units of a batch end together, as the first one ends when it fails
  const finish = (rec: UnitRecord) => {
    for (const m of members.slice(1)) setDone(m.id, { ...rec, unit: m.id });
    return setDone(u.id, rec);
  };
  // the batch is one piece of work: a plan change that moves or splits a unit does not fit it
  const unitChoices = batch
    ? UNIT_CHOICES.filter((x) => !["defer", "move", "split", "need"].includes(x))
    : UNIT_CHOICES;
  // the lane starts a unit only after its needs and after are done; a code dependency that failed
  // skips the unit, and a failed order dependency holds nothing back
  const needs = u.needs.map((n) => records[n]);
  // a dependent of a skipped unit goes on the way the decision agent named. A skipped one is not
  // started; one that continues, or that was deferred behind a named unit, reads its skip notice; a
  // deferred one with no unit to go behind goes to the decision agent when its lane reaches it.
  const cs = cascade[u.id] || [];
  const skippedWith = cs.find((x) => x.way === "skip");
  if (skippedWith) return finish({ unit: u.id, failed: true, skippedWith: skippedWith.from });
  const unplaced = cs.filter((x) => x.way === "defer" && !x.placed);
  const excused = (r: UnitRecord) => cs.some((x) => r.unit === x.from || x.group.has(r.unit));
  const bad = needs.find((r) => r && r.failed && !excused(r));
  if (bad) {
    report.blocked.push({ unit: u.id, because: bad.unit });
    return finish({ unit: u.id, failed: true, blockedBy: bad.unit });
  }
  await copyFor(u.id, "Implement");
  const deps = dependentsOf(u.id).filter(
    (d) => !(args.done && args.done[d.unit] && !args.done[d.unit].at),
  );
  if (unplaced.length) {
    const what = `${u.id} was deferred after the skip of ${[...new Set(unplaced.map((x) => x.from))].join(", ")} with no unit to go behind, and its lane has reached it`;
    const c = await consultAndCarry({
      unit: u.id,
      own: u.id,
      lane,
      fb: u.id,
      wt: wtOf(line),
      base: "HEAD",
      design: u.design,
      section: u.section,
      what,
      // a unit that has not started finds the history of its lane checked below
      choices: ["continue", ...UNIT_CHOICES.filter((x) => x !== "repair")],
      dependents: deps,
    });
    for (const x of unplaced) x.placed = true;
    // the stop is about the plan, not the commits of the lane: no recovery makes it go away
    if (c.choice === "stop")
      throw Object.assign(
        new Error(`stop: the decision agent stopped the lane at ${u.id}: ${c.reason}`),
        { noLastChance: true },
      );
    if (c.choice === "rewind") return { unit: u.id, rewind: c };
    if (["defer", "move", "split", "need"].includes(c.choice))
      return { unit: u.id, replanned: c.choice, saved: "nothing, the unit had not started" };
    if (c.choice === "skip") {
      report.failedUnits.push({
        unit: u.id,
        reason: `${what}; the decision agent chose skip: ${c.reason}`,
      });
      await applyCascade(u, c, "nothing, the unit had not started");
      return finish({ unit: u.id, failed: true, deferred: unplaced[0].from });
    }
  }
  // the lane holds only recorded commits, and its head is the commit of the last recorded unit
  // before this one
  const checks = lineChecks(u);
  const resume = checks.resume();
  const history = (label: string) =>
    unitCommit(label, "Implement", `history ${wtOf(line)}`, {
      base: checks.startBase(),
      head: checks.recHead(),
      ...checks.named(),
    });
  const h = await history(`history ${u.id}`);
  if (!h.ok) {
    const input = () => checks.input([...coveredOf(line)], true);
    const { v, said } = await recoverUntil(
      (errors) => ({
        event: "unexpected git history",
        unit: u.id,
        lane,
        wt: wtOf(line),
        phase: "Implement",
        design: u.design,
        what: `before ${u.id} started: ${errors.join("; ")}`,
        accepts: `HEAD is ${checks.recHead()}. Or, when the commits had to be written again: the worktree is clean and on ${checks.branch()}, every commit of ${checks.startBase()}..HEAD is the commit of a unit (its Round-Unit trailer), and it holds those of ${JSON.stringify([...input().units, ...input().contains])} in their order, the last of "units" at HEAD.`,
      }),
      async (r, again) => {
        const same = await history(`history ${u.id} ${again}`);
        if (same.ok) return same;
        const written = await checks.verify(input());
        if (written.ok && r?.ok) {
          checks.adopt(written);
          return written;
        }
        return { ...same, errors: [...same.errors, ...written.errors] };
      },
      h,
    );
    if (!v.ok) {
      report.failedUnits.push({
        unit: u.id,
        reason: `the git history of the lane is not the recorded one after the recovery, so the lane stops: ${v.errors.join("; ")}. The recovery agent said: ${said}`,
      });
      return finish({ unit: u.id, failed: true, stopped: true });
    }
  }
  // A failure that the checks do not decide goes to the decision agent. Skip saves the edits (and
  // the commits after resetTo) and cleans the worktree, so the lane goes on; stop stops the lane
  // and leaves the worktree as it is. A skip names how every dependent goes on. defer, move and
  // split change the live plan (the edits are saved the same way and the unit is started again
  // where the plan puts it), and rewind goes back to an earlier unit of the lane.
  const ask = (what: string, base: string, choices = unitChoices, tried = "", evidence = "") =>
    consultAndCarry({
      unit: u.id,
      own: u.id,
      lane,
      fb: u.id,
      wt: wtOf(line),
      base,
      design: u.design,
      section: u.section,
      what,
      tried,
      evidence,
      choices,
      dependents: choices.includes("skip") ? deps : [],
    });
  // the decision agent chose repair: the recovery role changes the commits of the lane as the
  // answer says, the script checks the lane by git, and the unit starts again
  const repairUnit = async (c: Consulted, what: string, resetTo: string): Promise<UnitOutcome> => {
    const stop = (why: string) => {
      report.failedUnits.push({
        unit: u.id,
        reason: `${what}; the decision agent chose repair (${c.repair}), ${why}`,
      });
      return finish({ unit: u.id, failed: true, stopped: true });
    };
    if ((repairs[u.id] || 0) >= MAX_REPAIRS)
      return stop(
        "but the lane was repaired twice already for this unit (repairs and last chances together), so it stops",
      );
    repairs[u.id] = (repairs[u.id] || 0) + 1;
    // a unit that resumed after its commit loses that commit with the repair: it is saved with the
    // commits after the one below it
    const below = resume ? checks.input([], false).head : resetTo;
    const sv = await rescue(
      {
        wt: wtOf(line),
        label: u.id,
        tag: "repair",
        phase: "Implement",
        why: what,
        fb: u.id,
        lane,
        event: "repair: save the edits",
      },
      below,
    );
    if (!sv || !sv.ok)
      return stop(
        `and the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`,
      );
    const done = await checks.change(
      "repair",
      `${what}. The decision agent chose repair: ${c.repair} (${c.reason})`,
      // the line may not lose the commits of other lanes that it holds
      [...coveredOf(line), ...(c.contains || [])],
    );
    if (!done.ok)
      return stop(
        `and the lane is not repaired, so it stops: ${done.errors.join("; ")}. The recovery agent said: ${done.said}`,
      );
    restoreOf[u.id] = sv.note;
    return { unit: u.id, replanned: "repair", saved: sv.note };
  };
  const endUnit = async (c: Consulted, what: string, resetTo: string): Promise<UnitOutcome> => {
    if (c.choice === "repair") return repairUnit(c, what, resetTo);
    // the recovery role gets the last word before a stop of the decision agent
    if (c.choice === "stop") {
      const saved = await lastChance(u, `${what}; the decision agent chose stop: ${c.reason}`);
      if (saved) return { unit: u.id, replanned: "a recovery in place of a stop", saved };
    }
    // the rewind saves the edits itself, after the range is drained
    if (c.choice === "rewind") return { unit: u.id, rewind: c };
    if (["defer", "move", "split", "need"].includes(c.choice)) {
      const sv = await rescue(
        {
          wt: wtOf(line),
          label: u.id,
          tag: c.choice,
          phase: "Implement",
          why: what,
          fb: u.id,
          lane,
          event: `plan change: ${c.choice}`,
        },
        resetTo,
      );
      if (sv && sv.ok) {
        // the lane is rebased onto the units it needs from now on, so the edits come back after it
        if (c.choice === "need") restoreOf[u.id] = sv.note;
        return { unit: u.id, replanned: c.choice, saved: sv.note };
      }
      report.failedUnits.push({
        unit: u.id,
        reason: `${what}; the decision agent chose ${c.choice}, and the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`,
      });
      return finish({ unit: u.id, failed: true, stopped: true });
    }
    report.failedUnits.push({
      unit: u.id,
      reason: `${what}; the decision agent chose ${c.choice}: ${c.reason}`,
    });
    if (c.choice !== "stop") {
      const event = (c.dependents || []).length
        ? "a skip whose edits another unit needs"
        : /restart limit/.test(what)
          ? "restart limit"
          : "skip";
      const sv = await rescue(
        {
          wt: wtOf(line),
          label: u.id,
          tag: "skip",
          phase: "Implement",
          why: what,
          fb: u.id,
          lane,
          event,
        },
        resetTo,
      );
      if (sv && sv.ok) {
        await applyCascade(u, c, sv.note);
        return finish({ unit: u.id, failed: true, saved: sv.note });
      }
      report.failedUnits.push({
        unit: u.id,
        reason: `the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`,
      });
    }
    return finish({ unit: u.id, failed: true, stopped: true });
  };
  let impl: ImplReply;
  let c: CommitReply;
  // the units of the batch with the files that each may touch, and every path that was reported
  const batchInput = () => ({
    parent,
    batch: members.map((m) => ({
      unit: m.id,
      files: m.files,
      changed: [...(impl.changedPaths || []), ...(impl.outsideFiles || []).map((o) => o.path)],
    })),
  });
  let parent: string;
  let extra = "";
  let head0: string;
  // a step that answers with one commit: the sha comes in its own field and is checked here, and an
  // answer that is not a full sha is asked for once more
  const shaStep = async (label: string, prompt: string) => {
    const first = await run("haiku", prompt, {
      label,
      role: "runner",
      phase: "Implement",
      schema: SHA_SCHEMA,
    });
    if (!first || !first.ok || isSha(first.sha)) return first;
    return run(
      "haiku",
      `${prompt}\nYour last answer gave "${first.sha}" as the sha. The "sha" field holds only the 40 hexadecimal digits of the commit; anything else goes to "note".`,
      { label: `${label} again`, role: "runner", phase: "Implement", schema: SHA_SCHEMA },
    );
  };
  if (resume) {
    // the commit of the unit is on the lane already: read what the steps below need from it
    const r = await shaStep(
      `resume ${u.id}`,
      `Work in the worktree ${wtOf(line)}. Run git rev-parse HEAD, git rev-parse HEAD^ and git show --name-only --format= HEAD. Return ok true only when HEAD is ${resume.sha}; the sha of HEAD^ is "sha" (only the 40 hexadecimal digits) and the paths that the commit changes are "detail", one entry each.`,
    );
    if (!r || !r.ok || !isSha(r.sha)) {
      const what = `the commit ${resume.sha} of ${u.id}, where the run resumes at ${resume.at}, is not the head of the lane: ${r ? r.note || `the parent sha "${r.sha}" is not a commit sha` : "no answer"}`;
      return endUnit(await ask(what, "HEAD"), what, "");
    }
    parent = head0 = r.sha;
    extra = typeof resume.extra === "string" ? resume.extra : "";
    impl = {
      report: "",
      changedPaths: r.detail || [],
      outsideFiles: [],
      questions: [],
      commands: [],
      blocked: "",
    };
    c = {
      ok: true,
      sha: resume.sha,
      message: resume.subject || u.title,
      deviations: [],
      undeclared: [],
      headMoved: false,
    };
  } else {
    // the commits of the units that this unit needs in other lanes come by a rebase of its line, and
    // a join brings the commits of the branches it joins by cherry-pick; what the integrator cannot
    // solve goes to the decision agent
    for (const step of [
      () => fetchLine(u, line),
      () => (u.branch === undefined ? joinBranches(u) : null),
    ]) {
      const f = await step();
      if (f && f.stop) {
        report.failedUnits.push({ unit: u.id, reason: f.stop });
        return finish({ unit: u.id, failed: true, stopped: true });
      }
      if (f && f.what !== undefined) return endUnit(await ask(f.what, f.at), f.what, f.at);
    }
    let measureNote = "";
    if (u.measureRequests.length) {
      const key = u.measureRequests.join(",");
      if (!measured[key])
        measured[key] = heavy(() =>
          call(
            "measure",
            measurePrompt(
              u.measureRequests.map((id) => ({
                id,
                what: `request ${id}: read it in ${DIR}/measure-requests-*.md`,
                decides: `unit ${u.id}`,
              })),
              `unit-${u.id}`,
              u.id,
            ),
            {
              label: `measure for ${u.id}`,
              role: "measurer",
              schema: MEASURE_SCHEMA,
              reads: readList("measurer", u.id),
              scope: u.id,
            },
          ),
        );
      const m = await measured[key];
      if (m) for (const n of m.needsMac) report.needsMac.push({ unit: u.id, ...n });
      measureNote = m
        ? `Measurement requests ${u.measureRequests.join(", ")} are answered in ${m.resultFile}${m.failed.length ? " (failed: " + JSON.stringify(m.failed) + ")" : ""}. Where a result contradicts the design, the result wins: say so in your report.`
        : `The measurement of the requests ${u.measureRequests.join(", ")} failed: decide by the design.`;
    }
    if (u.bench === "baseline") measureNote += baselineText(u, line);
    const headBefore = await shaStep(
      `head ${u.id}`,
      `Work in the worktree ${wtOf(line)}. Run git rev-parse HEAD and return the sha as "sha" with ok true.`,
    );
    if (!headBefore || !headBefore.ok || !isSha(headBefore.sha)) {
      const what = "the head of the lane could not be read before the implementer started";
      return endUnit(await ask(what, "HEAD"), what, "");
    }
    head0 = headBefore.sha;
    let finished: ReturnType<typeof finish> | null = null;
    let attempt = 0;
    const exec = u.bench === "baseline" ? benchExec : heavy;
    // the loop of the implementer ends early (and the decision agent is consulted) when a reply says
    // the unit is blocked or not built, when the decision agent answered a question with a plan
    // change, or when STALL_ROUNDS replies in a row ask and change nothing new
    const seen = new Set<string>();
    const carried: unknown[] = [];
    let stall = 0;
    let haltWhy = "";
    let haltContinues = 0;
    let restored = "";
    if (restoreOf[u.id]) {
      // the edits of an earlier try were saved before the lane was rebased onto the units it needs
      const saved = restoreOf[u.id];
      delete restoreOf[u.id];
      const rs = await restoreSaved(
        { wt: wtOf(line), label: u.id, tag: "restore", phase: "Implement", fb: u.id, lane },
        saved,
      );
      restored =
        rs && rs.ok
          ? `The commits of the lane changed (a rebase onto the units you need, or a repair), and your earlier edits (saved in ${saved}) are back in the worktree: finish the unit from them.\n`
          : `The commits of the lane changed (a rebase onto the units you need, or a repair). Your earlier edits are saved in ${saved}.patch and under ${saved}/; ${rs ? `these did not come back cleanly: ${(rs.detail || []).join(", ") || rs.note}` : "putting them back gave no answer"}. Read the patch and redo those parts.\n`;
    }
    // questions, advice, rejected departures and audits that find a change needed all restart the
    // implementer, within one limit
    let res: Awaited<ReturnType<typeof askLoop<ImplReply>>>;
    for (;;) {
      res = await askLoop<ImplReply>({
        halt: () => haltWhy,
        ask: async (answers, round) => {
          attempt = round;
          const given = [...carried, ...answers];
          const r = await exec(() =>
            call(
              u.model,
              `Work in the worktree ${wtOf(line)} (branch lane/${args.version}/${line}). Implement unit ${u.id} of ${args.version}.
${readingText(readList("implementer", u.id), u.id)}
Read the design ${u.design}, section ${u.section}, whole, and the entry of the unit in ${DIR}/UNITS.md. The unit: ${JSON.stringify(u)}.
Edits that an earlier run left in this worktree are an earlier try of this unit (the role file says what to do with them).
${measureNote}${searchText(DIR)}
${specNotes[u.id] ? `The integration before this unit met conflicts between two designs and kept the behaviour of the base, so the other design's behaviour is missing or broken in the tree you start from: ${specNotes[u.id]}. Build the unit so that both designs hold; declare every path you change for it outside ${JSON.stringify(u.files)} in outsideFiles.\n` : ""}${rewound[u.id] ? `This unit is done again after a rewind: ${rewound[u.id]}. Its earlier work is saved in ${DIR}/rescued/ (rewind-${slug(u.id)}-*).\n` : ""}${restored}${given.length ? "Decisions and advice already given to you (follow them and do not ask a question that they answer again; continue the work from the files as you left them): " + JSON.stringify(given) : ""}
Build the unit as the design says. ${P.standards.what} are in the submodules of ${REPO}/${P.standards.dir}; when one that you need is missing, list it in neededSpecs (path under ${P.standards.dir}/, url, reason) and go on. ${ENV(targetOf(line))}. Run ${P.formatCommands.join(" and ")} before you finish (a file of an earlier commit that a formatter changes is yours to leave: say so in outsideFiles), keep zero warnings, run the tests and checks of the files you touched and these commands: ${JSON.stringify(u.checks)}. Run no git command and start no agent. When the unit cannot be built in this worktree as it is (a unit it builds on is missing underneath, the lane has the wrong base), say why in blocked and stop: you cannot rebase the lane, and asking the same question again changes nothing. Never return no changed path without blocked, noChange or a question. Return noChange true, with the reason in noChangeReason, only when the unit needs no change at all, and only after you tried to make the problem happen in more than one way (an Opus agent audits that claim). Follow the design. When you build something in another way than the design says, declare it in designDeviations (what, the section, the reason, the evidence: a test that shows the same behaviour, a measurement of memory or speed, or why it is simpler); the decision agent accepts it or not. Declare every path outside ${JSON.stringify(u.files)} in outsideFiles with a one-line reason (a section of a design or a line of code). When the unit is built, write its commit message in "message": the planned title "${u.title}" (another only when the message rules that you read require it), then the body by those rules, and no trailer: the script adds them. When the design leaves something open and you cannot decide it by the design, the standards or the decision record, do not guess: put it in questions (the question, the context, the options) and stop; you are started again with the answer.${batch ? batchText(members, wtOf(line), TOOLS, modelTrailer(u)) : ""}
${u.kind === "commit" ? "" : "This unit commits nothing: " + (u.kind === "measure" ? "run its measurement and write the results where the design says." : "do the task of the unit.")}
Final reply: the schema (the commands you ran with their exit codes).`,
              {
                label: `impl ${u.id}`,
                role: "implementer",
                schema: IMPL_SCHEMA,
                reads: readList("implementer", u.id),
                scope: u.id,
              },
            ),
          );
          if (r) {
            for (const x of r.suppressions || []) report.suppressions.push({ stage: u.id, ...x });
            const blocked = (r.blocked || "").trim();
            const devs = r.designDeviations || [];
            const asking = r.questions.length > 0 || (r.adviceRequests || []).length > 0;
            const fresh = [
              ...(r.changedPaths || []),
              ...(r.outsideFiles || []).map((o) => o.path),
              ...devs.map((d) => `deviation: ${d.what}`),
            ].filter((x) => !seen.has(x));
            if (blocked) haltWhy = `the implementer of ${u.id} is blocked: ${blocked}`;
            else if (
              u.kind === "commit" &&
              !asking &&
              !r.noChange &&
              !devs.length &&
              !(r.changedPaths || []).length
            )
              haltWhy = `the implementer of ${u.id} reported no changed path, no question and no no-change claim: the unit is not built (its report: ${r.report})`;
            else if (asking && !fresh.length && ++stall >= STALL_ROUNDS)
              haltWhy = `the implementer of ${u.id} asked ${stall} times in a row without a new change: ${JSON.stringify([...r.questions.map((q) => q.question), ...(r.adviceRequests || []).map((a) => a.question)])}`;
            else if (!asking || fresh.length) stall = 0;
            for (const x of fresh) seen.add(x);
          }
          return r;
        },
        asks: (r) =>
          r.questions.length > 0 ||
          (r.adviceRequests || []).length > 0 ||
          !!r.noChange ||
          (r.designDeviations || []).length > 0,
        serve: async (r) => {
          if (r.questions.length || (r.adviceRequests || []).length) {
            const served = await serveAsks(u.id, wtOf(line), u.design, u.id, r);
            const change = served
              .map((a) => (a as { planChange?: string }).planChange)
              .find((p) => !!p);
            if (change)
              haltWhy = `the decision agent answered a question of ${u.id} with a change of the plan: ${change}`;
            return served;
          }
          if (r.noChange) {
            const au = await auditNoChange(u, line, r, attempt);
            if (!au)
              await twoFailures({
                unit: u.id,
                lane,
                wt: wtOf(line),
                phase: "Implement",
                design: u.design,
                what: `the no-change audit ${attempt} of ${u.id} gave no answer after its retry`,
              });
            const aq = {
              unit: u.id,
              question: `Does unit ${u.id} need a change? The implementer said no; an Opus audit followed (${au ? au.resultFile : "no answer"}).`,
            };
            const ad = {
              decision:
                au && au.confirmed
                  ? `No change: ${au.summary}`
                  : `A change is needed: ${au ? au.change : "the audit gave no answer, build the unit as the design says"}`,
              basis: au ? au.evidence : "",
              provisional: !au,
              measurements:
                au && au.resultFile ? [{ id: `audit-${u.id}`, file: au.resultFile }] : [],
            };
            judged(
              "no-change audit",
              u.id,
              aq.question,
              ad.decision,
              ad,
              await appendLedger(`ledger ${aq.unit}`, "Decide", aq.unit, aq.question, ad),
            );
            if (au && au.confirmed) {
              await rescue({
                wt: wtOf(line),
                label: u.id,
                tag: "skip",
                phase: "Implement",
                why: "An audit confirmed that the unit needs no change",
                fb: u.id,
                lane,
                event: "a unit that needs no change",
              });
              report.skipped.push({
                unit: u.id,
                reason: r.noChangeReason || r.report,
                audit: au.summary,
                evidence: au.evidence,
                resultFile: au.resultFile,
              });
              finished = finish({ unit: u.id, lane, skipped: true });
              return [];
            }
            return [
              {
                question: "You judged that the unit needs no change.",
                decision: au
                  ? `An audit shows that a change is needed: ${au.change}`
                  : "The audit gave no answer: build the unit as the design says.",
                basis: au ? au.evidence : "",
                provisional: !au,
              },
            ];
          }
          const devs = r.designDeviations || [];
          const rejected: unknown[] = [];
          for (const dv of devs) {
            const d = await decide({
              unit: u.id,
              design: u.design,
              fb: u.id,
              kind: "deviation",
              question: `The implementer of ${u.id} departs from the design ${u.design} section ${dv.section}: ${dv.what}. Its reason: ${dv.reason}. Its evidence: ${dv.evidence}. Is the departure accepted?`,
              context: dv.evidence,
            });
            const ok = d.approval === "yes";
            if (!report.designDeviations.some((x) => x.unit === u.id && x.what === dv.what))
              report.designDeviations.push({
                unit: u.id,
                what: dv.what,
                section: dv.section,
                reason: dv.reason,
                evidence: dv.evidence,
                accepted: ok,
                decision: d.decision,
                basis: d.basis,
                provisional: d.provisional,
              });
            if (!ok)
              rejected.push({
                question: `Your departure from the design: ${dv.what}`,
                decision: d.decision,
                basis: d.basis,
                provisional: d.provisional,
              });
          }
          return rejected;
        },
        max: MAX_RESTARTS,
      });
      if (finished) return finished;
      if (!res.halted) break;
      // a halt goes to the decision agent: continue takes its answer into the next start of the
      // implementer, anything else ends the unit as the choice says (a plan change among them)
      const why = res.halted;
      const given = [...carried, ...res.answers];
      const c = await ask(
        why,
        head0,
        haltContinues < MAX_HALT_CONTINUES ? ["continue", ...unitChoices] : unitChoices,
        `answers and advice given: ${JSON.stringify(given)}`,
        res.last ? `its last report: ${res.last.report}` : "",
      );
      if (c.choice !== "continue") return endUnit(c, why, head0);
      haltContinues++;
      carried.push(...res.answers, {
        question: `The script stopped you here: ${why}`,
        decision: c.reason,
        basis: c.basis,
      });
      stall = 0;
      haltWhy = "";
      seen.clear();
    }
    const { answers, last: lastImpl } = res;
    if (res.out) impl = res.out;
    else {
      // the edits stay unless the decision agent chooses otherwise
      const open = lastImpl
        ? [
            ...lastImpl.questions.map((q) => q.question),
            ...(lastImpl.adviceRequests || []).map((a) => a.question),
          ]
        : [];
      const what = lastImpl
        ? `the implementer reached its restart limit (${MAX_RESTARTS} restarts) with these open: ${JSON.stringify(open)}`
        : "the implementer gave no answer after one retry";
      const c = await ask(
        what,
        head0,
        ["continue", "partial", ...unitChoices],
        `answers and advice given: ${JSON.stringify(answers)}`,
        lastImpl ? `its last report: ${lastImpl.report}` : "",
      );
      if (c.choice !== "continue" && c.choice !== "partial") return endUnit(c, what, head0);
      if (c.choice === "partial")
        await leaveOutPart(
          { wt: wtOf(line), label: u.id, tag: "impl", phase: "Implement", fb: u.id, lane },
          c.leaveOut,
        );
      report.failures.push({ stage: u.id, what, choice: c.choice, reason: c.reason });
      impl = lastImpl
        ? { ...lastImpl, questions: [] }
        : {
            report: "",
            changedPaths: [],
            outsideFiles: [],
            questions: [],
            commands: [],
            blocked: "",
          };
    }
    if (u.bench === "baseline") {
      const bl = await run(
        "haiku",
        `Work in ${REPO}. Read only. Return ok true only when these files exist and are not empty: ${[...P.benchOutputs, "medians.json"].map((f) => `${ROOT}/bench/baseline/${f}`).join(", ")}. Otherwise return ok false and name the missing ones as "note".`,
        { label: `baseline check ${u.id}`, role: "runner", phase: "Implement", schema: GIT_SCHEMA },
      );
      if (!bl || !bl.ok)
        report.unresolved.push({
          stage: `${u.id} baseline`,
          id: "(baseline)",
          content: "",
          reason: `the baseline of the performance gate is missing, so the gates of the later units cannot run: ${bl ? bl.note : "no answer"}`,
        });
    }
    if (u.kind !== "commit") return finish({ unit: u.id, lane, kind: u.kind });
    // what the worktree holds is not committed as this unit when the implementer reports nothing of
    // its own: the edits of an earlier try are not its work (the decision agent decides)
    if (!(impl.changedPaths || []).length && !(impl.outsideFiles || []).length) {
      const what = `the implementer of ${u.id} reported no changed path, so nothing is committed as the unit`;
      return endUnit(await ask(what, head0), what, head0);
    }
    parent = headBefore && isSha(headBefore.sha) ? headBefore.sha : "(unknown)";
    // a batch does not add standard repositories in the middle of its commits
    if (batch && impl.neededSpecs && impl.neededSpecs.length)
      report.needsSpecs.push({
        unit: u.id,
        specs: impl.neededSpecs,
        note: "a batch does not add standard repositories: its commits were made as they are",
      });
    else if (impl.neededSpecs && impl.neededSpecs.length) {
      const sp = await call(
        "sonnet",
        `Work in the worktree ${wtOf(line)} (branch lane/${args.version}/${line}). You are the committer. The implementer of unit ${u.id} needs these standard repositories as submodules: ${JSON.stringify(impl.neededSpecs)}. The model that wrote the content is ${TRAILER.sonnet}. ${readingText(readList("committer", u.id), u.id)}
Final reply: ok, and the sha of HEAD after your commits as "sha" (only the 40 hexadecimal digits).`,
        {
          label: `specs ${u.id}`,
          role: "committer",
          schema: SHA_SCHEMA,
          reads: readList("committer", u.id),
          scope: u.id,
        },
      );
      if (!sp)
        await twoFailures({
          unit: u.id,
          lane,
          wt: wtOf(line),
          phase: "Implement",
          design: u.design,
          what: `the specs commit of ${u.id} gave no answer after its retry`,
        });
      if (!sp || !sp.ok || !isSha(sp.sha))
        report.needsSpecs.push({
          unit: u.id,
          specs: impl.neededSpecs,
          note: sp
            ? sp.note || (sp.ok ? `the specs commit gave "${sp.sha}", not a commit sha` : "")
            : "no answer",
        });
      else if (sp.sha !== parent) {
        extra = `${parent}..${sp.sha}`;
        parent = sp.sha;
      }
    }
    // the implementer wrote the message, so a tool makes the commit; the committer is called for
    // what the tool refuses (a path that nobody reported, no message)
    let why = "the implementer wrote no message";
    let made: CommitReply | null = null;
    if (batch) {
      // the implementer made the commits of the batch itself, with the tool: they are checked here
      const built = await unitCommit(
        `batch ${u.id}`,
        "Implement",
        `batch ${wtOf(line)}`,
        batchInput(),
      );
      if (!built.ok || !built.sha) {
        const what = `the commits of the batch ${u.batch} are not as the plan says: ${built.errors.join("; ")}`;
        return endUnit(await ask(what, head0), what, head0);
      }
      made = {
        ok: true,
        sha: built.sha,
        message: (built.units || []).map((x) => x.subject).join("; "),
        headMoved: false,
        deviations: impl.outsideFiles || [],
        undeclared: [],
      };
    } else if (String(impl.message ?? "").trim()) {
      const trailer = modelTrailer(u);
      const t = await unitCommit(`commit ${u.id}`, "Implement", `commit ${wtOf(line)}`, {
        unit: u.id,
        parent,
        message: impl.message,
        trailers: [trailer],
        changed: impl.changedPaths || [],
        outside: (impl.outsideFiles || []).map((o) => o.path),
      });
      if (t.ok && t.sha)
        made = {
          ok: true,
          sha: t.sha,
          message: t.message ?? impl.message ?? "",
          headMoved: !!t.headMoved,
          deviations: impl.outsideFiles || [],
          undeclared: [],
        };
      else why = t.errors.join("; ");
    }
    made ??= await call("sonnet", commitPrompt(u, line, parent, impl, why), {
      label: `commit ${u.id} by agent`,
      role: "committer",
      schema: COMMIT_SCHEMA,
      reads: readList("committer", u.id),
      scope: u.id,
    });
    if (!made || !made.ok) {
      const what = `the commit failed: ${made ? made.note : "no answer"}`;
      return endUnit(await ask(what, head0), what, head0);
    }
    c = made;
  }
  for (const d of c.deviations) report.deviations.push({ unit: u.id, ...d });
  for (const p of c.undeclared) report.undeclared.push({ unit: u.id, path: p });
  if (c.headMoved)
    report.undeclared.push({ unit: u.id, path: "(the implementer made a commit of its own)" });
  // a unit that resumes at a later step skips the steps before it
  const from = resume ? (resume.at as "review" | "checks" | "record") : "review";
  if (from === "review") {
    // the bench is measured before the review, and the reviewers get the table as reference data
    const pre = u.bench === "gate" ? await benchMeasure(u, line, "pre", null) : null;
    const benchState = pre ? { dir: pre.dir, file: pre.resultFile, n: 0 } : null;
    await reviewStage({
      benchState,
      afterFold: benchState ? benchAfterFold(u, line, benchState, true) : null,
      kind: "commit",
      fb: u.id,
      lane,
      first: "sonnet",
      label: `${u.id}`,
      phase: "Implement",
      wt: wtOf(line),
      target: targetOf(line),
      base: parent,
      design: u.design,
      declared: c.deviations,
      diff: batch
        ? `the ${members.length} commits ${parent}..HEAD of the lane, one for each of the units ${members.map((m) => m.id).join(", ")} (git log ${parent}..HEAD, then git show of each)`
        : `the head commit of the lane, the commit of unit ${u.id} (git show HEAD; it was ${c.sha} before any fold)`,
      where: batch
        ? `The commits under review are the last ${members.length} commits of the lane (units ${members.map((m) => m.id).join(", ")}). Fixups made for a commit are folded into it, so they stay the last ones.`
        : `The commit under review is the head commit of the lane (unit ${u.id}). Fixups made for it are folded into it, so it stays the head.`,
    });
  }
  const uc =
    from === "record"
      ? { red: [] }
      : await checkLoop(
          {
            id: u.id,
            branch: `lane/${args.version}/${line}`,
            wt: wtOf(line),
            target: targetOf(line),
            base: parent,
            kind: "commit",
            phase: "Implement",
            design: u.design,
            rounds: UNIT_CHECK_ROUNDS,
            fb: u.id,
            lane,
          },
          [],
          "fix",
        );
  if (uc.red.length) {
    // a new test that fails is left out of the commit and saved as a patch; an existing one stays
    // and is listed
    const lo = await call(RECOVERY_MODEL, leaveOutTestsPrompt(u, line, parent, uc.red), {
      label: `leaveout ${u.id} tests`,
      role: "recovery",
      schema: LEAVEOUT_SCHEMA,
      reads: readList("recovery", u.id),
      scope: u.id,
    });
    await logRecovery({
      event: "a new test that stays red",
      unit: u.id,
      lane,
      what: JSON.stringify(uc.red),
      ok: !!(lo && lo.ok),
      actions: lo
        ? lo.leftOut.map((t) => ({
            what: `left out the new test ${t.test} (${lo.patch})`,
            why: t.cause,
            check: lo.note,
          }))
        : [],
      note: lo ? lo.note : "the recovery agent gave no answer",
    });
    await guard(`leaveout ${u.id} tests`, lane, "Implement");
    if (!lo)
      await twoFailures({
        unit: u.id,
        lane,
        wt: wtOf(line),
        phase: "Implement",
        design: u.design,
        what: `the leave-out of the red tests of ${u.id} gave no answer after its retry`,
      });
    if (lo) {
      for (const t of lo.leftOut) report.leftOutTests.push({ unit: u.id, ...t, patch: lo.patch });
      for (const t of lo.existing)
        report.failures.push({
          stage: `${u.id} checks`,
          test: t.test,
          step: t.step,
          what: "an existing test fails",
        });
    }
    for (const x of uc.red)
      report.failures.push({
        stage: `${u.id} checks`,
        step: x.step,
        what: x.command,
        note: lo ? lo.note : "the leave-out agent gave no answer",
      });
  }
  const tipPrompt = `Work in the worktree ${wtOf(line)}. Run git log -1 --format=%H%n%s and return the sha as "note". Put one entry in "detail" for every path that git status --porcelain prints (no entry when it prints nothing). Return ok false when the subject starts with "fixup!" or "squash!", otherwise ok true.`;
  let tip = await run("haiku", tipPrompt, {
    label: `tip ${u.id}`,
    role: "runner",
    phase: "Implement",
    schema: GIT_SCHEMA,
  });
  if (tip && (!tip.ok || (tip.detail || []).length > 0)) {
    // the formatter or the fixer left changes, and each change goes into the commit that last
    // touched its path
    await settle(
      {
        wt: wtOf(line),
        base: parent,
        label: u.id,
        phase: "Implement",
        tag: "tip",
        target: targetOf(line),
        fb: u.id,
        lane,
      },
      false,
    );
    tip = await run("haiku", tipPrompt, {
      label: `tip ${u.id} again`,
      role: "runner",
      phase: "Implement",
      schema: GIT_SCHEMA,
    });
  }
  if (!tip || !tip.ok || (tip.detail || []).length > 0) {
    const why = !tip
      ? "the head of the lane could not be read"
      : !tip.ok
        ? "a fixup commit is at the head of the lane"
        : `the worktree is not clean: ${(tip.detail || []).join(", ")}`;
    const what = `the fold of the fixes failed: ${why}`;
    return endUnit(await ask(what, head0), what, head0);
  }
  // the record that the PR branches are built from is read by git, and HEAD must be one commit
  // on the head before the unit (a re-run can record the lane tip as a unit's commit). A failed
  // record, or a tree that lost files, goes to the recovery role, and the record is checked again.
  const recordInput = batch
    ? batchInput()
    : {
        unit: u.id,
        parent,
        files: u.files,
        changed: [...(impl.changedPaths || []), ...(impl.outsideFiles || []).map((o) => o.path)],
      };
  // a batch is checked by the mode that reads every one of its commits
  const recordLabel = batch ? `batch ${u.id} record` : `record ${u.id}`;
  const recordMode = batch ? "batch" : "record";
  let k = await unitCommit(recordLabel, "Implement", `${recordMode} ${wtOf(line)}`, recordInput);
  if (!k.ok) {
    const event = k.truncated ? "truncated tree" : "failed unit record check";
    const { v, said } = await recoverUntil(
      (errors) => ({
        event,
        unit: u.id,
        lane,
        wt: wtOf(line),
        phase: "Implement",
        design: u.design,
        what: `the record of the commit of ${u.id} on ${parent} failed: ${errors.join("; ")}`,
        accepts: batch
          ? `${parent}..HEAD are exactly one commit for each of the units ${members.map((m) => m.id).join(", ")}, in a row and in this order, none a fixup, each changing a path of its own files and deleting no path outside them; the worktree is clean.`
          : `HEAD is one commit on ${parent}, no fixup, that changes a path of ${JSON.stringify(u.files)} and deletes no path outside the unit; the worktree is clean.`,
      }),
      (_, again) =>
        unitCommit(
          `${recordLabel} ${again}`,
          "Implement",
          `${recordMode} ${wtOf(line)}`,
          recordInput,
        ),
      k,
    );
    k = v;
    if (!k.ok) {
      report.failedUnits.push({
        unit: u.id,
        reason: `the commit of ${u.id} could not be recorded, so the lane stops before a PR branch is built on a wrong record: ${k.errors.join("; ")}. The recovery agent said: ${said}`,
      });
      return finish({ unit: u.id, failed: true, stopped: true });
    }
  }
  if (batch) {
    // each unit of the batch is recorded with its own commit
    const recs = members.map((m, i) => {
      const x = (k.units || [])[i];
      return { unit: m.id, lane, sha: x?.new ?? k.sha, subject: x?.subject, extra: i ? "" : extra };
    });
    for (const r of recs)
      report.commits.push({ unit: r.unit, sha: r.sha, message: r.subject ?? "" });
    for (const r of recs.slice(1)) setDone(r.unit, r);
    return setDone(u.id, recs[0]!);
  }
  const rec = { unit: u.id, lane, sha: k.sha, subject: k.subject, extra };
  report.commits.push({ unit: u.id, sha: rec.sha, message: c.message });
  return finish(rec);
}
