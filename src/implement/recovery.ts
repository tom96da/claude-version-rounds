// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendLedger, call, field, searchText, usageStop } from "#core";

import {
  BASE,
  DIR,
  RECOVERY_AGAIN_MODEL,
  RECOVERY_MODEL,
  RECOVERY_TRIES,
  REPO,
  ROOT,
} from "./config.ts";
import type { ConsultTicket, Consulted } from "./consult.ts";
import { consult } from "./consult.ts";
import { args } from "./input.ts";
import { plan } from "./plan.ts";
import { readList, readingText } from "./reading.ts";
import { unitCommit } from "./runner.ts";
import { GIT_SCHEMA, PLAN_CHOICES, RECOVERY_SCHEMA } from "./schemas.ts";
import { records, report, slug, guardStart, setGuardStart, judged } from "./state.ts";

/** One call of the recovery role, for the end report. */
export interface RecoveryEntry {
  /** What happened. */
  event: string;
  /** The unit or stage, the key of its feedback copy. */
  unit: string;
  /** The lane. */
  lane?: string;
  /** What the call was told. */
  what?: string;
  /** Whether the work can go on. */
  ok: boolean;
  /** What the agent did. */
  actions: { what: string; why: string; check: string }[];
  /** The note of the agent. */
  note: string;
}
/** An event that goes to the recovery role. */
export interface RecoveryEvent {
  /** What happened. */
  event: string;
  /** The unit or stage, the key of its feedback copy. */
  unit: string;
  /** The lane. */
  lane?: string;
  /** The worktree the agent works in. */
  wt: string;
  /** The phase of the call. */
  phase?: string;
  /** The design of the unit. */
  design?: string;
  /** What happened, in detail. */
  what?: string;
  /** What the step after the call accepts, which the script checks. */
  accepts?: string;
}
/** Where a set of edits is saved and taken out. */
export interface SaveContext {
  /** The label of the place. */
  label: string;
  /** A tag that tells two saves of one place apart. */
  tag?: string;
  /** The event, by default skip. */
  event?: string;
  /** Why the edits are taken out. */
  why?: string;
  /** The worktree. */
  wt: string;
  /** The key of the feedback copy. */
  fb: string;
  /** The lane, none for the whole version. */
  lane?: string;
  /** The phase of the call. */
  phase?: string;
}

/**
 * The branches and worktrees the run owns. After every recovery and integrator call a runner
 * compares the branches, the worktrees and the remote with the start of the run (roles/recovery.md,
 * "Refused"), since the script cannot stop a command of an agent. A difference stops the lane and
 * is listed first in the end report.
 */
export const OWN = {
  branches: [`lane/${args.version}/`, "backup-", ...args.prs.map((p) => p.branch)],
  worktrees: `${ROOT}/`,
};
/**
 * The branches that no agent may move: the base of the run and the names that the project file
 * gives (main, release/* and develop when it gives none). Other branches are the user's own work.
 */
export const PROTECTED = [
  ...new Set([BASE, ...(args.project.protectedBranches ?? ["main", "release/*", "develop"])]),
];
/** The branches of the run that move when a tool writes their commits again. */
export const MOVING = [`lane/${args.version}/`, ...args.prs.map((p) => p.branch)];
/** The count of saved sets of edits. */
export let saveSeq = 0;

/**
 * A rewind answered deep inside a unit travels to the lane loop, which drains the range and carries
 * it out.
 *
 * @param c - the answer of the consultation
 * @returns the error that carries the answer
 */
export function rewindError(c: Consulted) {
  return Object.assign(
    new Error(`rewind: the decision agent chose to go back to ${c.rewind?.target}: ${c.reason}`),
    { rewind: c },
  );
}
/**
 * The text of a thrown value: its message, or the value itself when it has none.
 *
 * @param e - a thrown value
 * @returns the text
 */
export function errText(e: unknown) {
  return String(field(e, "message") || e);
}
/**
 * The answer a rewind error carries.
 *
 * @param e - a thrown value
 * @returns the answer of the rewind, or undefined for any other error
 */
export function rewindOf(e: unknown): Consulted | undefined {
  // only rewindError sets the field
  return e instanceof Error && "rewind" in e ? (e.rewind as Consulted) : undefined;
}
/** The next number of a saved set of edits. */
export function nextSaveSeq() {
  return ++saveSeq;
}
/**
 * The name of a saved set of edits.
 *
 * @param ctx - the place of the edits
 * @returns the name
 */
export function saveName(ctx: SaveContext) {
  return `${ctx.label}-${ctx.tag || "x"}-${nextSaveSeq()}`.replace(/[^A-Za-z0-9]+/g, "-");
}

/** Takes the snapshot that every recovery and integrator call is compared with. */
export async function guardAtStart() {
  const gs = await unitCommit("guard start", "Setup", `guard ${REPO}`, {
    own: OWN,
    protect: PROTECTED,
  });
  if (gs.ok && gs.snapshot) setGuardStart(gs.snapshot);
  else
    report.unresolved.push({
      stage: "guard",
      id: "(guard)",
      content: "",
      reason: `no snapshot of the branches, worktrees and remote was taken, so no recovery or integrator call is compared: ${gs.errors.join("; ")}`,
    });
}
/**
 * Compares the branches, the worktrees and the remote with the start of the run.
 *
 * @param after - the label of the call before
 * @param lane - the lane of the call
 * @param phase - the phase of the caller
 * @throws when the comparison finds a refused operation
 */
export async function guard(after: string, lane: string | undefined, phase: string | undefined) {
  if (!guardStart) return;
  const v = await unitCommit(`guard ${after}`, phase, `guard ${REPO}`, {
    own: OWN,
    protect: PROTECTED,
    start: guardStart,
  });
  if (v.ok) return;
  // a runner that got no JSON from the tool is no finding of the guard
  if (v.notRun) {
    report.unresolved.push({
      stage: after,
      id: "(guard)",
      content: "",
      reason: `the comparison after ${after} did not run: ${v.errors.join("; ")}`,
    });
    return;
  }
  report.refused.push({ after, lane, errors: v.errors });
  throw new Error(`refused: after ${after}: ${v.errors.join("; ")}`);
}
/**
 * Records a call of the recovery role in the decision record and at the head of the end report.
 *
 * @param e - the call
 */
export async function logRecovery(e: RecoveryEntry) {
  report.recovery.push(e);
  const q = { unit: e.unit, question: `Recovery: ${e.event}` };
  const acts = e.actions.map((a) => `${a.what} (why: ${a.why}; check: ${a.check})`).join("; ");
  const d = {
    decision: `${e.ok ? "" : "the work cannot go on: "}${acts || "no action"}`,
    basis: e.what,
    citations: [],
    measurements: [],
    recovery: true,
  };
  judged(
    "recovery",
    e.unit,
    q.question,
    d.decision,
    d,
    await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d),
  );
}
/** The last call of the recovery role for each unit. */
const earlier: Record<string, RecoveryEntry> = {};
/**
 * Calls the recovery role on an event, with the stronger model and what was done before when it
 * was called for the unit already. A plan change that the agent asks for goes to the decision
 * agent.
 *
 * @param ev - the event
 * @returns the reply of the recovery agent, or null when it gave none
 * @throws a stop or a rewind that the decision agent chose
 */
export async function recover(ev: RecoveryEvent) {
  const recs = plan.units
    .filter((x) => x.lane === ev.lane && records[x.id] && records[x.id].sha)
    .map((x) => ({
      unit: x.id,
      sha: records[x.id].sha,
      subject: records[x.id].subject || x.title,
    }));
  const label = `recover ${ev.unit} ${slug(ev.event)}`;
  // a design change is no failure of the unit
  const failure = ev.event !== "design change";
  const before = failure ? earlier[ev.unit] : undefined;
  const r = await call(
    before ? RECOVERY_AGAIN_MODEL : RECOVERY_MODEL,
    `Work in the worktree ${ev.wt}${String(ev.wt).startsWith(`${ROOT}/wt/`) ? ` (branch lane/${args.version}/${ev.wt.split("/").pop()})` : ""}. You are the recovery agent of the implementation round of ${args.version}.
${readingText(readList("recovery", ev.unit), ev.unit)}${searchText(DIR)}
Event: ${ev.event}. Where: ${ev.unit}. What happened: ${ev.what}
The recorded commits of the lane: ${JSON.stringify(recs)}. The run directory: ${ROOT}.${ev.accepts ? `\nThe next step accepts only this, and the script checks it by git: ${ev.accepts}` : ""}${before ? `\nAn earlier recovery of ${ev.unit} (${before.event}) did: ${JSON.stringify(before.actions)}. It said: ${before.note}. When this call is about the same failure, find out why that was not enough.` : ""}
Final reply: the schema.`,
    {
      label,
      role: "recovery",
      schema: RECOVERY_SCHEMA,
      reads: readList("recovery", ev.unit),
      scope: ev.unit,
    },
  );
  const entry = {
    event: ev.event,
    unit: ev.unit,
    lane: ev.lane,
    what: ev.what,
    ok: !!(r && r.ok),
    actions: r ? r.actions : [],
    note: r ? r.note : "the recovery agent gave no answer",
  };
  if (failure) earlier[ev.unit] = entry;
  await logRecovery(entry);
  await guard(label, ev.lane, ev.phase || "Implement");
  // only the decision agent changes the plan; defer, move and split hold once checked, and a rewind
  // goes to the lane
  if (r && String(r.consult || "").trim()) {
    const c = await consultAndCarry({
      unit: ev.unit,
      fb: ev.unit,
      wt: ev.wt,
      lane: ev.lane,
      design: ev.design,
      what: `the recovery agent asks for a plan change after the event "${ev.event}": ${r.consult}`,
      choices: ["continue", ...PLAN_CHOICES, "stop"],
    });
    if (c.choice === "stop")
      throw new Error(`stop: the decision agent stopped the lane at ${ev.unit}: ${c.reason}`);
    if (c.choice === "rewind") throw rewindError(c);
  }
  return r;
}
/**
 * Calls the recovery role until a check holds, at most RECOVERY_TRIES times.
 *
 * @param event - the event, from the errors that are left
 * @param check - the check after a call, which gets the reply of the agent
 * @param failed - the failed check before the first call
 * @returns the last check, and what the agent said last
 */
export async function recoverUntil<T extends { ok: boolean; errors: string[] }>(
  event: (errors: string[]) => RecoveryEvent,
  check: (r: Awaited<ReturnType<typeof recover>>, again: string) => Promise<T>,
  failed: T,
) {
  let v = failed;
  let said = "nothing";
  for (let n = 1; n <= RECOVERY_TRIES && !v.ok; n++) {
    const r = await recover(event(v.errors));
    said = r?.note || "nothing";
    v = await check(r, n === 1 ? "again" : `again ${n}`);
  }
  return { v, said };
}
/**
 * The same for a stage after the units. The check is made only when the agent says that the work can
 * go on, and an error of the recovery role (a stop it brought) leaves the check failed. A refused
 * operation ends the stage.
 *
 * @param event - the event, from the errors that are left
 * @param check - the check after a call
 * @param failed - the failed check before the first call
 * @returns the last check
 * @throws when the usage ended the run
 */
export async function repairStage<T extends { ok: boolean; errors: string[] }>(
  event: (errors: string[]) => RecoveryEvent,
  check: (again: string) => Promise<T>,
  failed: T,
): Promise<T> {
  try {
    const done = await recoverUntil(
      event,
      // a check may write a branch, so it is not made when the agent gives up
      async (r, again) =>
        r?.ok
          ? check(again)
          : {
              ...failed,
              errors: [...failed.errors, "the recovery agent found that the work cannot go on"],
            },
      failed,
    );
    return done.v;
  } catch (e) {
    // the end of the usage, and an operation that the script refused, are no failure of the check
    if (usageStop() || errText(e).startsWith("refused:")) throw e;
    return { ...failed, errors: [...failed.errors, errText(e)] };
  }
}
/**
 * Calls the recovery role for a call that gave no answer after its retry, at a place with no
 * consultation.
 *
 * @param ev - the event
 * @throws a stop when the work cannot go on
 */
export async function twoFailures(ev: Omit<RecoveryEvent, "event">) {
  const asked = { ...ev, event: "two failures of one agent" };
  let r = await recover(asked);
  // a second look, with the stronger model, before the lane stops
  if (r && !r.ok) r = await recover(asked);
  if (r && !r.ok)
    throw new Error(
      `stop: after ${ev.what}, the recovery agent found that the work cannot go on: ${r.note}`,
    );
}
/**
 * Saves the edits of a worktree and takes them out. The work is saved before anything is taken out:
 * the diff, the untracked files and, with resetTo, the commits after resetTo. Only then is the
 * worktree cleaned.
 *
 * @param ctx - the place of the edits
 * @param resetTo - the commit the worktree is reset to, none to keep the commits
 * @returns the reply of the recovery agent, or null when it gave none
 */
export async function rescue(ctx: SaveContext, resetTo?: string) {
  const name = saveName(ctx);
  const at = `${DIR}/rescued/${name}`;
  const event = ctx.event || "skip";
  const why = ctx.why || "A unit or a fixer stopped before it finished";
  const label = `discard ${name}`;
  const save = (model: Parameters<typeof call>[0], tag: string, before: string) =>
    call(
      model,
      `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${args.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: ${event}. ${why}, so its edits are taken out of this worktree. Save them to ${at}: the patch ${at}.patch, the untracked files under ${at}/${resetTo ? `, and the commits after ${resetTo} under ${at}/commits` : ""}. Then take them out${resetTo ? ` and reset the worktree to ${resetTo}` : ""}.
Final reply: ok true only when git status --porcelain prints nothing at the end, and the place of the saved patch as "note".${before}`,
      {
        label: `${label}${tag}`,
        role: "recovery",
        schema: GIT_SCHEMA,
        reads: readList("recovery", ctx.fb),
        scope: ctx.fb,
      },
    );
  let r = await save(RECOVERY_MODEL, "", "");
  // the lane would stop without the save, so the stronger model tries once more
  if (!r?.ok)
    r = await save(
      RECOVERY_AGAIN_MODEL,
      " again",
      `\nAn earlier try failed: ${r?.note || "no answer"}. Keep what it saved already.`,
    );
  await logRecovery({
    event,
    unit: ctx.fb,
    lane: ctx.lane,
    what: why,
    ok: !!(r && r.ok),
    actions: r
      ? [
          {
            what: `saved the edits to ${at}${resetTo ? ` with the commits after ${resetTo}` : ""} and took them out${resetTo ? `, reset to ${resetTo}` : ""}`,
            why,
            check: r.ok ? "the worktree is clean" : r.note,
          },
        ]
      : [],
    note: r ? r.note : "the recovery agent gave no answer",
  });
  await guard(label, ctx.lane, ctx.phase);
  return r;
}
/**
 * Puts back the edits that `rescue` saved before a rebase. The patch is applied with a three-way
 * merge and the untracked files are copied back; what does not apply stays in the saved place.
 *
 * @param ctx - the place of the edits
 * @param saved - where `rescue` saved them (the patch, or the directory beside it)
 * @returns the reply of the recovery agent, or null when it gave none; "detail" lists the paths
 *   that could not be put back
 */
export async function restoreSaved(ctx: SaveContext, saved: string) {
  const at = saved.replace(/\.patch$/, "");
  const label = `restore ${ctx.label}`;
  const r = await call(
    RECOVERY_MODEL,
    `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${args.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: restore. The edits of ${ctx.label} were saved to ${at}.patch (and the untracked files under ${at}/) before the commits of its lane changed (a rebase onto the units it needs from now on, or a repair). Put them back: apply the patch with git apply --3way, apply each patch under ${at}/commits in order the same way (they are commits that left the lane: put their changes back uncommitted), and copy the untracked files from ${at}/ to the same paths of the worktree. Leave the saved files where they are. Commit nothing.
Final reply: ok true when every part is back; otherwise ok false and the paths that could not be put back as "detail" (a patch that does not apply cleanly stays in place for the implementer to read). The paths you put back are in "note".`,
    {
      label,
      role: "recovery",
      schema: GIT_SCHEMA,
      reads: readList("recovery", ctx.fb),
      scope: ctx.fb,
    },
  );
  await logRecovery({
    event: "restore",
    unit: ctx.fb,
    lane: ctx.lane,
    what: `the edits saved to ${at} are put back after the commits of the lane changed`,
    ok: !!(r && r.ok),
    actions: r
      ? [
          {
            what: `applied ${at}.patch with a three-way merge and copied the untracked files back`,
            why: "the commits of the lane changed under the unit",
            check: r.ok ? "every part is back" : `not back: ${(r.detail || []).join(", ")}`,
          },
        ]
      : [],
    note: r ? r.note : "the recovery agent gave no answer",
  });
  await guard(label, ctx.lane, ctx.phase);
  return r;
}
/**
 * Leaves out the part of the uncommitted edits that the decision agent named (the choice partial),
 * saved as a patch. The rest stays.
 *
 * @param ctx - the place of the edits
 * @param part - the part to leave out
 * @returns the reply of the recovery agent, or null when it gave none
 */
export async function leaveOutPart(ctx: SaveContext, part: string) {
  const name = saveName(ctx);
  const label = `leaveout ${name}`;
  const g = await call(
    RECOVERY_MODEL,
    `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${args.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: partial. The decision agent chose to leave this part of the uncommitted edits out: ${part}. The patch: ${DIR}/left-out/${name}.patch, its untracked files under ${DIR}/left-out/${name}/.
Final reply: ok, and the patch path as "note".`,
    {
      label,
      role: "recovery",
      schema: GIT_SCHEMA,
      reads: readList("recovery", ctx.fb),
      scope: ctx.fb,
    },
  );
  await logRecovery({
    event: "partial",
    unit: ctx.fb,
    lane: ctx.lane,
    what: part,
    ok: !!(g && g.ok),
    actions: g
      ? [
          {
            what: `left out ${part} as ${DIR}/left-out/${name}.patch`,
            why: "the decision agent chose partial",
            check: g.ok ? "git diff no longer shows the part" : g.note,
          },
        ]
      : [],
    note: g ? g.note : "the recovery agent gave no answer",
  });
  await guard(label, ctx.lane, ctx.phase);
  report.leftOutParts.push({
    stage: ctx.label,
    part,
    patch: g && g.ok ? g.note : `not saved: ${g ? g.note : "no answer"}`,
  });
  return g;
}
/**
 * Consults the decision agent. An answer that changes the purpose or the specification of a design
 * is carried out by the recovery role, which adapts the design files; the decision agent flagged it
 * "report afterwards".
 *
 * @param t - the ticket of the consultation
 * @returns the answer of the consultation
 */
export async function consultAndCarry(t: ConsultTicket) {
  const c = await consult(t);
  if (String(c.designChange || "").trim() && c.choice !== "stop")
    await recover({
      event: "design change",
      unit: t.unit,
      lane: t.lane,
      wt: t.wt,
      phase: "Implement",
      design: t.design,
      what: `the decision agent answered ${c.choice} and changed a design: ${c.designChange}. Adapt the design files that the change touches (the later designs included) and say what you changed.`,
    });
  return c;
}
