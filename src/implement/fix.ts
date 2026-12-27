// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { askLoop, call, holdsDecision, searchText } from "#core";
import type { FromSchema } from "#core";

import { advise } from "./advice.ts";
import { DIR, ENV, MAX_RESTARTS, P, STALL_ROUNDS } from "./config.ts";
import { consult } from "./consult.ts";
import { decide } from "./decide.ts";
import { heavy } from "./heavy.ts";
import { args } from "./input.ts";
import { readList, readingText } from "./reading.ts";
import { leaveOutPart, rescue, twoFailures } from "./recovery.ts";
import { unitCommit } from "./runner.ts";
import { CHOICES, FIX_SCHEMA, GIT_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/** A finding of a review or a check, as the fixer gets it. */
export interface ReviewFinding {
  /** The id of the finding. */
  id: string;
  /** What is wrong. */
  content: string;
  /** Why it is wrong. */
  evidence: string;
  /** The commit it names. */
  commit: string;
  /** A finding or a suggestion. */
  kind?: string;
  /** The expected effect of a suggestion. */
  effect?: string;
  /** Frequency times severity. */
  score?: number;
  /** Why it got its score. */
  scoreReason?: string;
}

/** The reply of a fixer. */
export type FixReply = FromSchema<typeof FIX_SCHEMA>;
/** The fixer's answer to one finding. */
export type Resolution = FixReply["resolutions"][number];

/** A worktree whose uncommitted changes a committer settles. */
export interface SettleSite {
  /** The worktree. */
  wt: string;
  /** The commit the range starts from. */
  base: string;
  /** The label of the place. */
  label: string;
  /** The phase of the call. */
  phase?: string;
  /** A tag that tells two settles of one place apart. */
  tag?: string;
  /** The key of the feedback copy. */
  fb: string;
  /** The lane, none for the whole version. */
  lane?: string;
  /** What the fold also has to keep. */
  foldNote?: string;
  /** The build directory of the formatters, when the place has one. */
  target?: string;
}

/** A place where findings are fixed. */
export interface FixSite extends SettleSite {
  /** A commit, a PR or the whole version. */
  kind?: string;
  /** The design of the place. */
  design?: string;
  /** Where the fixer works, in a sentence. */
  where: string;
  /** The build directory of the fixer. */
  target: string;
  /** The lane the fold backs up: its backup reference is refs/rounds/<version>/backup/<backupTag>. */
  backupTag?: string;
  /** Runs after a fold that held. */
  afterFold?: ((resolutions: Resolution[], ctx: FixSite) => Promise<unknown>) | null;
}

/** The outcome of a fixer run, its reply or a skip that saved its edits. */
type FixerOutcome =
  | (FixReply & { skipped?: undefined; note?: string })
  | { skipped: true; note: string };

export function fixPrompt(
  ctx: FixSite,
  findings: ReviewFinding[],
  decisions: unknown[] | null,
  answers: unknown[],
) {
  return `Work in the worktree ${ctx.wt}. ${ctx.where}
${readingText(readList("fixer", ctx.fb), ctx.fb)}
You fix the findings of a review. ${ENV(ctx.target)}.
${decisions ? "Decisions for the escalated findings: " + JSON.stringify(decisions) : ""}
${answers && answers.length ? "Decisions and advice already given for your questions: " + JSON.stringify(answers) : ""}
Findings: ${JSON.stringify(findings)}${searchText(DIR)}
Final reply: the schema.`;
}

export function foldText(ctx: Pick<FixSite, "backupTag" | "base" | "foldNote">) {
  return `The fold: the backup reference refs/rounds/${args.version}/backup/${ctx.backupTag} (git update-ref it at HEAD before the fold; it is not a branch), the base ${ctx.base}. ${ctx.foldNote || ""}`;
}

export function fixupPrompt(
  ctx: FixSite,
  changes: FixReply["changesByCommit"],
  messages: NonNullable<FixReply["messages"]> = [],
) {
  return `Work in the worktree ${ctx.wt}. You are the committer. ${readingText(readList("committer", ctx.fb), ctx.fb)}
The job: the fixups of a fix pass in the range ${ctx.base}..HEAD, then the fold. The changes of the fixer, by the commit they belong to: ${JSON.stringify(changes)}.${messages.length ? ` The commits that get another message, each with the message (keep the trailers of the commit): ${JSON.stringify(messages)}.` : ""}
${foldText(ctx)}
Final reply: ok, a note, and in detail the new sha of every commit that was changed.`;
}

export function settlePrompt(site: SettleSite, runFormat: boolean, hint = "") {
  return `Work in the worktree ${site.wt}. You are the committer. ${readingText(readList("committer", site.fb), site.fb)}
The job: settling the uncommitted changes in the range ${site.base}..HEAD${runFormat ? `, after the formatters ${P.formatCommands.join(" and ")}` : ""}.${hint ? `\nThe tool that settles the plain cases could not do it here: ${hint}` : ""}
${foldText({
  ...site,
  backupTag: (site.wt || "")
    .split("/")
    .pop()
    ?.replace(/[^A-Za-z0-9-]+/g, "-"),
})}
Final reply: ok, and the remaining paths in "detail".`;
}

/**
 * The name of the backup reference of a lane, from its worktree.
 *
 * @param wt - the worktree
 * @returns the name
 */
export const backupTagOf = (wt: string | undefined) =>
  (wt || "")
    .split("/")
    .pop()
    ?.replace(/[^A-Za-z0-9-]+/g, "-") ?? "";

/**
 * Has a committer settle the uncommitted changes of a worktree.
 *
 * @param site - the worktree and its range
 * @param runFormat - whether the formatters run first
 * @returns the reply of the committer, or null when it gave none
 */
export async function settle(site: SettleSite, runFormat: boolean) {
  // what the formatters change goes into the commits by the tool, and only a case that needs a
  // decision (a new file, a conflict, a formatter that failed) goes to the committer
  // in one command of one runner: the formatters, whose exit code the tool reads, and the settle
  const formatters = runFormat ? P.formatCommands.map((c) => `( ${c} )`).join(" && ") : "";
  const before = formatters
    ? `( cd '${site.wt}' && ${formatters} ) > /dev/null 2>&1; export FORMAT_EXIT=$?; `
    : "";
  const done = await unitCommit(
    `settle ${site.label}`,
    "Commit",
    `settle ${site.wt}`,
    {
      base: site.base,
      backup: `refs/rounds/${args.version}/backup/${backupTagOf(site.wt)}`,
    },
    before,
  );
  if (done.ok) return { ok: true, note: "", detail: [] as string[] };
  const r = await call("sonnet", settlePrompt(site, runFormat, done.errors.join("; ")), {
    label: `settle ${site.label} by agent`,
    role: "committer",
    schema: GIT_SCHEMA,
    reads: readList("committer", site.fb),
    scope: site.fb,
  });
  if (!r)
    await twoFailures({
      unit: site.fb,
      lane: site.lane,
      wt: site.wt,
      phase: site.phase,
      what: `the settling of ${site.label} gave no answer after its retry`,
    });
  return r;
}

/**
 * Serves the asks of an implementer or a fixer, sending each question to the decision agent and
 * each advice request to the adviser.
 *
 * @param unit - the unit or stage that asks
 * @param wt - the worktree the adviser reads
 * @param design - the design to read
 * @param fb - the key of the feedback copy
 * @param r - the reply that asks
 * @returns the answers, in the order of the reply
 */
export async function serveAsks(
  unit: string,
  wt: string,
  design: string | undefined,
  fb: string,
  r: {
    questions: { question: string; context: string; options?: string[] }[];
    adviceRequests?: { kind: string; question: string; context: string }[];
  },
) {
  const answers: unknown[] = [];
  for (const q of r.questions) {
    const d = await decide({ unit, design, fb, ...q });
    answers.push({
      question: q.question,
      decision: d.decision,
      basis: d.basis,
      provisional: d.provisional,
      ...(d.planChange ? { planChange: d.planChange } : {}),
    });
  }
  for (const a of r.adviceRequests || []) {
    const ad = await advise(unit, wt, a.kind, a.question, a.context, fb);
    answers.push({
      adviceFor: a.question,
      advice: ad ? ad.advice : "the adviser gave no answer",
      basis: ad ? ad.basis : "",
    });
  }
  return answers;
}

/**
 * Questions go to the decision agent and advice requests to the adviser; both restart the fixer
 * (MAX_RESTARTS). A fixer that reaches the limit, or dies, keeps its edits, and the decision
 * agent chooses what happens to them.
 *
 * @param ctx - the place where the findings are fixed
 * @param findings - the findings
 * @param decisions - the decisions for the escalated findings, or null
 * @returns the reply of the fixer, or a skip that saved its edits
 */
export async function runFixer(
  ctx: FixSite,
  findings: ReviewFinding[],
  decisions: unknown[] | null,
): Promise<FixerOutcome> {
  let stall = 0;
  let haltWhy = "";
  let previous = "";
  const res = await askLoop<FixReply>({
    halt: () => haltWhy,
    ask: async (answers, attempt) => {
      const fx = await heavy(() =>
        call("sonnet", fixPrompt(ctx, findings, decisions, answers), {
          reads: readList("fixer", ctx.fb),
          scope: ctx.fb,
          label: `fix ${ctx.label} ${ctx.tag || ""}${decisions ? " escalated" : ""} ${attempt}`,
          role: "fixer",
          schema: FIX_SCHEMA,
        }),
      );
      if (!fx) return null;
      for (const o of fx.outsideFiles) report.deviations.push({ stage: ctx.label, ...o });
      for (const x of fx.suppressions || []) report.suppressions.push({ stage: ctx.label, ...x });
      const asked = JSON.stringify([
        ...fx.questions.map((q) => q.question),
        ...(fx.adviceRequests || []).map((a) => a.question),
      ]);
      if (asked === "[]" || asked !== previous) stall = 0;
      else if (++stall >= STALL_ROUNDS - 1)
        haltWhy = `the fixer asked the same ${asked} in ${stall + 1} replies in a row; the answers did not change what it can do`;
      previous = asked;
      return fx;
    },
    asks: (fx) => fx.questions.length > 0 || (fx.adviceRequests || []).length > 0,
    serve: (fx) => serveAsks(ctx.label, ctx.wt, ctx.design, ctx.fb, fx),
    max: MAX_RESTARTS,
  });
  if (res.out) return res.out;
  const { last, answers } = res;
  const left = last
    ? [
        ...last.questions.map((q) => q.question),
        ...(last.adviceRequests || []).map((a) => a.question),
      ]
    : [];
  const c = await consult({
    unit: ctx.label,
    fb: ctx.fb,
    wt: ctx.wt,
    base: ctx.base,
    design: ctx.design,
    choices: CHOICES,
    skipMeans:
      "the fix is not made; the fixer's edits are saved as a patch and taken out, and the findings stay open",
    what: res.halted
      ? res.halted
      : last
        ? `the fixer reached its restart limit (${MAX_RESTARTS} restarts) with these open: ${JSON.stringify(left)}`
        : "the fixer gave no answer after one retry",
    tried: `answers and advice given: ${JSON.stringify(answers)}`,
    evidence: `the findings: ${JSON.stringify(findings.map((f) => ({ id: f.id, content: f.content })))}${last ? "; the last resolutions: " + JSON.stringify(last.resolutions) : ""}`,
  });
  if (c.choice === "stop")
    throw new Error(`stop: the decision agent stopped the lane at ${ctx.label}: ${c.reason}`);
  if (c.choice === "skip") {
    const sv = await rescue({
      ...ctx,
      event: last ? "restart limit" : "skip",
      why: "A fixer stopped at its limit and the decision agent chose skip",
    });
    return {
      skipped: true,
      note:
        sv && sv.ok
          ? `its edits are saved in ${sv.note}`
          : `its edits could not be saved: ${sv ? sv.note : "no answer"}`,
    };
  }
  if (c.choice === "partial") await leaveOutPart(ctx, c.leaveOut);
  for (const q of left)
    report.unresolved.push({
      stage: ctx.label,
      id: "(open at the limit)",
      content: q,
      reason: `the fixer stopped at its limit; the decision agent chose ${c.choice}`,
    });
  if (last) return last;
  // with no reply to work from, the edits go into the commits that touched their paths last
  await settle(
    {
      wt: ctx.wt,
      base: ctx.base,
      label: ctx.label,
      phase: ctx.phase,
      tag: "kept",
      target: ctx.target,
      fb: ctx.fb,
      lane: ctx.lane,
    },
    true,
  );
  return {
    resolutions: [],
    changesByCommit: [],
    outsideFiles: [],
    questions: [],
    note: `the fixer stopped; the decision agent chose ${c.choice} and its edits were folded`,
  };
}

/**
 * One fix pass over the findings of a review or a check. A suggestion that is declined or not
 * answered goes to the suggestions, and every other finding left open goes to the unresolved.
 *
 * @param ctx - the place where the findings are fixed
 * @param findings - the findings
 * @returns the resolutions of the fixer and its reply
 */
export async function fixPass(ctx: FixSite, findings: ReviewFinding[]) {
  const content = (id: string) => {
    const f = findings.find((x) => x.id === id);
    return f ? f.content : "";
  };
  const isSuggestion = (id: string) => findings.find((x) => x.id === id)?.kind === "suggestion";
  // a suggestion that is declined or not answered is listed with the suggestions, never as
  // unresolved
  const open = (id: string, reason: string) => {
    const f: Partial<ReviewFinding> = findings.find((x) => x.id === id) || {};
    if (isSuggestion(id))
      report.suggestions.push({
        stage: ctx.label,
        id,
        content: f.content,
        effect: f.effect || "",
        evidence: f.evidence,
        state: "not adopted",
        note: reason,
      });
    else report.unresolved.push({ stage: ctx.label, id, content: content(id), reason });
  };
  const fx = await runFixer(ctx, findings, null);
  if (fx.skipped) {
    for (const f of findings) open(f.id, `the fixer stopped (${fx.note})`);
    return { resolutions: [], left: [], fx: null };
  }
  // "decided" holds only when the record has the decision the fixer names
  const checked = async (list: Resolution[]) => {
    const out: Resolution[] = [];
    for (const r of list) {
      const id = r.record ?? "";
      const holds =
        r.resolution !== "decided" || (await holdsDecision(`decision ${id}`, DIR, id, "Fix"));
      out.push(holds ? r : { ...r, resolution: "escalated" });
    }
    return out;
  };
  // the findings that stay open after a decision, for the next review
  const left: Resolution[] = [];
  const settled = (list: Resolution[]) =>
    list.filter((r) => r.resolution !== "escalated" && r.resolution !== "decided");
  const leaveDecided = (list: Resolution[]) => {
    for (const r of list.filter((x) => x.resolution === "decided")) {
      open(r.id, `left as decided in ${r.record}: ${r.evidence}`);
      left.push(r);
    }
  };
  let all = await checked(fx.resolutions);
  leaveDecided(all);
  let resolutions = settled(all);
  let changes = fx.changesByCommit;
  let messages = fx.messages ?? [];
  // a finding without a resolution goes to the fixer once more
  const missing = findings.filter((f) => !all.find((r) => r.id === f.id));
  if (missing.length) {
    const again = await runFixer(ctx, missing, null);
    if (!again.skipped) {
      const more = await checked(again.resolutions);
      leaveDecided(more);
      resolutions = resolutions.concat(settled(more));
      all = all.concat(more);
      changes = changes.concat(again.changesByCommit);
      messages = messages.concat(again.messages ?? []);
    }
  }
  const escalated = all.filter((r) => r.resolution === "escalated");
  if (escalated.length) {
    const decisions: unknown[] = [];
    for (const e of escalated) {
      const f = findings.find((x) => x.id === e.id);
      const d = await decide({
        unit: ctx.label,
        design: ctx.design,
        fb: ctx.fb,
        kind: "escalation",
        question: `Finding ${e.id}: ${content(e.id)}. The fixer escalated it (${e.evidence}). Answer FIX or BACKLOG at the start of your decision.`,
        context: f ? f.evidence : "",
      });
      decisions.push({
        id: e.id,
        decision: d.decision,
        basis: d.basis,
        provisional: d.provisional,
      });
      report.decisions.push({
        stage: ctx.label,
        id: e.id,
        content: content(e.id),
        decision: d.decision,
        basis: d.basis,
        provisional: d.provisional,
      });
    }
    const f2 = await runFixer(
      ctx,
      escalated.map((e) => findings.find((x) => x.id === e.id)).filter((f) => f !== undefined),
      decisions,
    );
    if (!f2.skipped) {
      const second = await checked(f2.resolutions);
      leaveDecided(second);
      for (const r of second.filter((x) => x.resolution !== "decided")) {
        if (r.resolution === "escalated") {
          open(r.id, `escalated a second time: ${r.evidence}`);
          left.push(r);
        } else resolutions.push(r);
      }
      changes = changes.concat(f2.changesByCommit);
      messages = messages.concat(f2.messages ?? []);
    } else {
      for (const e of escalated) open(e.id, "the fixer failed on the escalated finding");
    }
  }
  for (const f of findings)
    if (
      !resolutions.find((r) => r.id === f.id) &&
      !report.unresolved.find((u) => u.stage === ctx.label && u.id === f.id)
    )
      open(f.id, fx.note || "no resolution returned");
  for (const r of resolutions) {
    const f: Partial<ReviewFinding> = findings.find((x) => x.id === r.id) || {};
    if (isSuggestion(r.id))
      report.suggestions.push({
        stage: ctx.label,
        id: r.id,
        content: f.content,
        effect: f.effect || "",
        evidence: f.evidence,
        state: r.resolution === "fixed" ? "adopted" : "declined",
        note: r.evidence,
      });
    else if (r.resolution === "rejected" || r.resolution === "declined")
      report.rejected.push({
        stage: ctx.label,
        id: r.id,
        content: content(r.id),
        evidence: r.evidence,
      });
  }
  if (changes.length || messages.length) {
    const site = { ...ctx, backupTag: backupTagOf(ctx.wt) };
    // the tool makes the fixups and folds them; a case that needs a decision goes to the committer
    const done = await unitCommit(
      `fixup ${ctx.label} ${ctx.tag || ""}`,
      "Commit",
      `fixup ${ctx.wt}`,
      {
        base: ctx.base,
        backup: `refs/rounds/${args.version}/backup/${site.backupTag}`,
        changes,
        ...(messages.length ? { messages } : {}),
      },
    );
    const g = done.ok
      ? { ok: true, note: "" }
      : await call(
          "sonnet",
          `${fixupPrompt(site, changes, messages)}\nThe tool that makes the plain fixups could not do it here: ${done.errors.join("; ")}`,
          {
            reads: readList("committer", ctx.fb),
            scope: ctx.fb,
            label: `fixup ${ctx.label} ${ctx.tag || ""} by agent`,
            role: "committer",
            schema: GIT_SCHEMA,
          },
        );
    if (!g)
      await twoFailures({
        unit: ctx.fb,
        lane: ctx.lane,
        wt: ctx.wt,
        phase: ctx.phase,
        what: `the fixup and fold of ${ctx.label} gave no answer after its retry`,
      });
    if (!g || !g.ok) open("(fold)", `the fold failed: ${g ? g.note : "no answer"}`);
    else if (ctx.afterFold) await ctx.afterFold(resolutions, ctx);
  }
  return { resolutions, left, fx };
}
