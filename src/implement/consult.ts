// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendLedger, call, limit } from "#core";
import type { FromSchema } from "#core";

import { DIR, GOAL, REPO } from "./config.ts";
import { args } from "./input.ts";
import { PLAN_RUN, clone, deferIn, lineOf, plan, planWarnings, unitById } from "./plan.ts";
import { readList, readingText } from "./reading.ts";
import type { PlanResult, Rewind, Ticket } from "./replan.ts";
import { applyPlan, checkCandidate, planCandidate } from "./replan.ts";
import { PLAN_CHOICES, WAYS, consultSchema } from "./schemas.ts";
import { joined, records, report, running, judged } from "./state.ts";

/** A unit that depends on the unit of a ticket through needs. */
export interface Dependent {
  /** The unit. */
  unit: string;
  /** Its needs name the unit of the ticket. */
  direct: boolean;
}

/** A failure that goes to the decision agent. */
export interface ConsultTicket extends Ticket {
  /** The key of the feedback copy the decision agent reads. */
  fb: string;
  /** The worktree of the failure. */
  wt: string;
  /** What happened. */
  what: string;
  /** What was tried. */
  tried?: string;
  /** The evidence. */
  evidence?: string;
  /** The commit the diff starts from. */
  base?: string;
  /** The design of the unit. */
  design?: string;
  /** The section of the design. */
  section?: string;
  /** The choices the place can apply. */
  choices: string[];
  /** What skip means at this place. */
  skipMeans?: string;
  /** The dependents of the unit, for a skip. */
  dependents?: Dependent[];
}

/** The way a dependent of a skipped unit goes on, as the script carries it out. */
export interface DependentWay extends Dependent {
  /** Continue, defer or skip. */
  way: string;
  /** What it misses. */
  missing: string;
  /** What it uses instead. */
  instead: string;
  /** The unit it goes behind. */
  after: string;
  /** It was deferred behind that unit. */
  placed?: boolean;
  /** The script set the way. */
  by?: string;
}

/** The reply of the decision agent to a ticket. */
type ConsultReply = FromSchema<ReturnType<typeof consultSchema>>;

/** The answer to a ticket as the place applies it. */
export type Consulted = Omit<ConsultReply, "dependents" | "citations" | "repair" | "contains"> & {
  /** What a repair changes. */
  repair?: string;
  /** The units whose commits a repaired line must hold. */
  contains?: string[];
  /** The quoted passages of the basis. */
  citations: { file: string; line?: number; quote: string }[];
  /** The way of each dependent, for a skip. */
  dependents: DependentWay[];
  /** The plan choice that was refused twice. */
  refused?: string;
  /** The range a rewind does again. */
  rewind?: Rewind;
};

/** A consultation changes the live plan, so consultations run one at a time. */
const oneConsultation = limit(1);

export function consultPrompt(t: ConsultTicket) {
  return `Work in ${REPO}. You are the decision agent of the implementation round of ${args.version}. A consultation.
${readingText(readList("decider", t.fb), t.fb)}
Where: ${t.unit} (worktree ${t.wt}). What happened: ${t.what}
What was tried: ${t.tried || "nothing more"}
Evidence: ${t.evidence || "none"}
The diff: run git -C ${t.wt} status and git -C ${t.wt} diff ${t.base || "HEAD"} yourself. The design: ${t.design || GOAL}${t.section ? ", section " + t.section : ""}.
Choose one of ${JSON.stringify(t.choices)}.${t.skipMeans ? ` At this place skip means: ${t.skipMeans}.` : ""}${t.choices.some((c) => PLAN_CHOICES.includes(c)) ? ` The live plan is ${PLAN_RUN} when the plan changed in this run, otherwise ${DIR}/units.json.` : ""}${t.choices.includes("need") ? ` need: ${t.unit} (or "target") builds on the code of units it does not yet need, often units of its after in another lane: name them in addNeeds. They go from after into needs, its lane is rebased onto their commits, and the unit starts again with its earlier edits put back.` : ""}${t.choices.includes("repair") ? ` repair: the commits of the lane have to change before the work can go on (a commit it lacks, a commit that does not belong there, a wrong head). Only this choice starts the recovery role for that: write in "repair" what it has to change, and name in "contains" the units of other lines whose commits the lane must hold afterwards. The edits of ${t.unit} are saved and put back, the script checks the lane by git, and the unit starts again.` : ""}
${(t.dependents || []).length ? `The units that depend on ${t.unit} through needs ("direct": their needs name ${t.unit}): ${JSON.stringify(t.dependents)}.` : ""}
Final reply: the schema.`;
}

/**
 * A skip names a way for every dependent, and "continue" is refused for a dependent whose needs
 * name the skipped unit or a dependent that is skipped in the same answer.
 *
 * @param deps - the dependents of the skipped unit
 * @param ways - the way of each dependent in the answer
 * @returns the dependents whose continue is refused
 */
export function refusedContinue(deps: Dependent[], ways: Map<string, string>) {
  return deps.filter(
    (x) =>
      ways.get(x.unit) === "continue" &&
      (x.direct || unitById[x.unit].needs.some((n) => ways.get(n) === "skip")),
  );
}

/**
 * What a skip leaves unsaid or wrong about the dependents.
 *
 * @param d - the answer of the decision agent
 * @param deps - the dependents of the unit
 * @returns the problems, or "" when there are none
 */
export function cascadeProblem(d: ConsultReply | null, deps: Dependent[]) {
  if (!d || d.choice !== "skip" || !deps.length) return "";
  const ways = new Map<string, string>((d.dependents || []).map((x) => [x.unit, x.way]));
  const missing = deps.filter((x) => !WAYS.includes(String(ways.get(x.unit)))).map((x) => x.unit);
  const direct = refusedContinue(deps, ways).map((x) => x.unit);
  return [
    missing.length ? `no way is given for ${missing.join(", ")}` : "",
    direct.length
      ? `continue is refused for ${direct.join(", ")}, whose needs name the skipped unit or a unit skipped in this answer`
      : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/**
 * Checks an answer on the live plan before it holds, a skip that defers dependents behind named
 * units and a plan choice alike.
 *
 * @param d - the answer of the decision agent
 * @param t - the ticket
 * @param deps - the dependents of the unit
 * @returns the problem, empty when the answer holds, with the checked change
 */
export async function reviewAnswer(
  d: ConsultReply | null,
  t: ConsultTicket,
  deps: Dependent[],
): Promise<PlanResult> {
  const cascade = cascadeProblem(d, deps);
  if (!d) return { problem: "" };
  if (d.choice === "repair") {
    // only a ticket that offers repair has its fields
    const { repair, contains } = d as Pick<Consulted, "repair" | "contains">;
    const unknown = (contains || []).filter((n) => !records[n]?.sha);
    // contains brings commits under the lane; a fork of the lane comes onto it by its join
    const unjoined = (contains || []).filter((n) => {
      const v = unitById[n];
      return (
        v?.lane === unitById[t.unit]?.lane &&
        v.branch !== undefined &&
        lineOf(v) !== lineOf(unitById[t.unit]) &&
        !joined.has(lineOf(v))
      );
    });
    const problem = [
      unjoined.length
        ? `contains names units of a fork that is not joined into the lane: ${unjoined.join(", ")}; a repair does not join, choose another way`
        : "",
      String(repair || "").trim() ? "" : 'a repair says in "repair" what has to change',
      unknown.length ? `contains names units with no commit: ${unknown.join(", ")}` : "",
    ];
    return { problem: [cascade, ...problem].filter(Boolean).join("; ") };
  }
  if (PLAN_CHOICES.includes(d.choice)) {
    const p = await planCandidate(d, t);
    return { ...p, problem: [cascade, p.problem || ""].filter(Boolean).join("; ") };
  }
  const placed =
    d.choice === "skip"
      ? (d.dependents || []).filter((x) => x.way === "defer" && String(x.after || "").trim())
      : [];
  if (cascade || !placed.length) return { problem: cascade };
  const bad = placed.filter(
    (x) =>
      !unitById[x.unit] ||
      !unitById[x.after.trim()] ||
      x.after.trim() === x.unit ||
      records[x.unit] ||
      running.has(x.unit),
  );
  if (bad.length)
    return {
      problem: `a dependent cannot be deferred behind the unit named: ${bad.map((x) => `${x.unit} after "${x.after}"`).join(", ")}`,
    };
  const cand = { units: clone(plan.units), prs: clone(plan.prs) };
  const notes = placed
    .flatMap((x) => [
      `${x.unit} goes behind ${x.after.trim()}`,
      deferIn(cand.units, cand.prs, x.unit, x.after.trim()),
    ])
    .filter(Boolean);
  const p = await checkCandidate(cand, notes, `${t.unit} dependents`);
  return { ...p, problem: p.problem || "", placed: p.problem ? [] : placed.map((x) => x.unit) };
}

/**
 * Consults the decision agent. A failure that the checks do not decide goes to it as a ticket: what
 * happened, what was tried, the evidence, the diff and the design. It always chooses
 * (roles/decider.md), and the script applies the choice.
 *
 * @param t - the ticket
 * @returns the answer as the place applies it
 */
export function consult(t: ConsultTicket) {
  return oneConsultation(async () => {
    const deps = t.dependents || [];
    const opts = {
      role: "decider" as const,
      schema: consultSchema(t.choices, deps),
      reads: readList("decider", t.fb),
      scope: t.fb,
    };
    let d = await call("opus", consultPrompt(t), { ...opts, label: `consult ${t.unit}` });
    let rv = await reviewAnswer(d, t, deps);
    if (rv.problem) {
      const again = await call(
        "opus",
        `${consultPrompt(t)}\nYour answer was refused: ${rv.problem}. Answer again.`,
        { ...opts, label: `consult ${t.unit} again` },
      );
      if (again) {
        d = again;
        rv = await reviewAnswer(d, t, deps);
      }
    }
    // a dead agent is no decision; skip saves the edits, so nothing is lost
    const fallback = t.choices.includes("skip") ? "skip" : t.choices[0];
    const draft: Omit<Consulted, "dependents"> & { dependents?: unknown } = {
      ...(d || {
        choice: fallback,
        reason: "the decision agent gave no answer",
        basis: "",
        leaveOut: "",
        citations: [],
        designChange: "",
      }),
    };
    // a plan change that is still refused after the second answer does not hold, and the place goes
    // on by its fallback
    if (d && (PLAN_CHOICES.includes(d.choice) || d.choice === "repair") && rv.problem) {
      planWarnings.push({
        after: `consult ${t.unit}`,
        warning: `the ${d.choice} of the decision agent was refused twice, so ${fallback} holds: ${rv.problem}`,
      });
      Object.assign(draft, {
        choice: fallback,
        refused: d.choice,
        reason: `${d.reason} (the ${d.choice} was refused: ${rv.problem})`,
      });
    }
    // a dependent without a way, or with a refused continue, is deferred, as all of them are when
    // no answer came
    const ways = new Map(((d && d.dependents) || []).map((x) => [x.unit, x]));
    const wayOf = new Map([...ways].map(([k, x]) => [k, x.way]));
    const refused = new Set(refusedContinue(deps, wayOf).map((x) => x.unit));
    const placed = new Set(draft.choice === "skip" && !rv.problem ? rv.placed || [] : []);
    const dependents: DependentWay[] =
      draft.choice === "skip"
        ? deps.map((dep) => {
            const x = ways.get(dep.unit);
            return x && WAYS.includes(String(x.way)) && !refused.has(dep.unit)
              ? {
                  ...x,
                  direct: dep.direct,
                  ...(x.way === "defer" ? { placed: placed.has(dep.unit) } : {}),
                }
              : {
                  unit: dep.unit,
                  direct: dep.direct,
                  way: "defer",
                  missing: "",
                  instead: "",
                  after: "",
                  placed: false,
                  by: "script",
                };
          })
        : [];
    const c: Consulted = Object.assign(draft, { dependents });
    const ways2 = c.dependents.map(
      (x) =>
        `${x.unit}: ${x.way}${x.way === "continue" ? ` (missing: ${x.missing}; instead: ${x.instead})` : ""}${x.placed ? ` behind ${x.after}` : ""}${x.by ? " (set by the script)" : ""}`,
    );
    const cd = {
      decision: `${c.choice}: ${c.reason}${c.leaveOut ? " (left out: " + c.leaveOut + ")" : ""}${ways2.length ? "; the dependents: " + ways2.join(", ") : ""}`,
      basis: c.basis,
      citations: c.citations,
      measurements: [],
      provisional: !d,
    };
    const what = `Consultation: ${t.what}`;
    const lg = await appendLedger(
      `ledger ${t.unit}`,
      "Decide",
      t.unit,
      what,
      cd,
      c.designChange ? ["design change"] : [],
    );
    judged("consultation", t.unit, t.what, cd.decision, cd, lg);
    const verified = !!(lg && lg.basisVerified);
    const reasons = [
      ...(!d || !verified ? ["provisional"] : []),
      ...(c.designChange ? ["design change"] : []),
    ];
    if (reasons.length)
      report.reportAfterwards.push({
        unit: t.unit,
        kind: "consultation",
        question: what,
        decision: cd.decision,
        basis: c.basis,
        reportAfterwards: reasons,
        ...(c.designChange ? { designChange: c.designChange } : {}),
        ...(verified
          ? {}
          : { unverified: lg ? lg.unverified : ["the decision was not appended to the record"] }),
      });
    report.consultations.push({
      unit: t.unit,
      what: t.what,
      choice: c.choice,
      reason: c.reason,
      basis: c.basis,
      leaveOut: c.leaveOut,
      ...(c.dependents.length ? { dependents: c.dependents } : {}),
    });
    // the checked change holds from here (a defer, move or split, or the deferred dependents of a
    // skip); a rewind is carried out by the lane after the drain
    if (!rv.problem && rv.cand && (PLAN_CHOICES.includes(c.choice) || placed.size))
      await applyPlan(rv, t, c);
    if (c.choice === "rewind") c.rewind = rv.rewind;
    return c;
  });
}
