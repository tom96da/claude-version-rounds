// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect } from "bun:test";

import { expectNone, expectRuntimeClean, mostAtOnce, nullsRetriedOnce } from "../support/checks.ts";
import type { Call, Finding } from "../support/runtime.ts";
import { expectDecisions } from "./decisionChecks.ts";
import { events, facts, isHeavy, SCHEDULE } from "./facts.ts";
import type { Review } from "./facts.ts";
import { expectReading } from "./readingChecks.ts";
import type { DesignRun } from "./support.ts";

/** The limits, the schedule and the meeting points of the reviews. */
function expectSchedule(run: DesignRun): void {
  const { calls, args, out } = run;
  const { letter, allWritten, reviews } = facts(run);
  const { ev, reviewsOf, tag } = events(run);
  const maxOpus = args.maxOpus ?? args.project.maxOpus ?? 2;
  const maxFable = args.maxFable ?? args.project.maxFable ?? 1;
  expect({
    opus: mostAtOnce(calls, (c) => c.model === "opus") <= maxOpus,
    fable: mostAtOnce(calls, (c) => c.model === "fable") <= maxFable,
  }).toEqual({ opus: true, fable: true });

  // only a Fable review needs an Opus review of its designs before it
  const opusBeforeFable: string[] = [];
  for (const c of calls.filter(
    (k) => k.model === "fable" && /^(whole review fable|review )/.test(k.label),
  )) {
    const covered =
      c.label === "whole review fable"
        ? [
            ...(args.skipWrite ? args.designs.map((d) => d.letter) : []),
            ...calls
              .filter((k) => k.end < c.start && k.reply && k.label.startsWith("write "))
              .map((k) => letter(k.label) ?? ""),
          ]
        : [letter(c.label) ?? ""];
    for (const x of covered)
      if (
        !calls.some(
          (k) =>
            k.end < c.start && k.reply && k.model === "opus" && k.label.startsWith(`review ${x} `),
        )
      )
        opusBeforeFable.push(`${x} before "${c.label}"`);
  }
  expectNone("opusBeforeFable", opusBeforeFable);

  expectNone(
    "capOfEight",
    Object.keys(ev).filter(
      (x) =>
        reviewsOf(x).length > 8 ||
        reviewsOf(x).some((e) => e.round !== "whole" && Number(e.round) > 8),
    ),
  );

  const editors = calls.filter(
    (c) => /^(write|fix|apply measure) /.test(c.label) && letter(c.label),
  );
  expectNone(
    "oneEditorPerDesign",
    editors.flatMap((c) =>
      editors
        .filter((k) => k.i < c.i && letter(k.label) === letter(c.label) && k.end > c.start)
        .map((k) => `${c.label} while ${k.label}`),
    ),
  );

  const schedule: string[] = [];
  for (const x of Object.keys(ev))
    reviewsOf(x).forEach((e, k, rs) => {
      if (e.round === "whole") {
        if (!rs.some((r) => r.round !== "whole" && r.c.i < e.c.i))
          schedule.push(`${x} whole fable before its round 1`);
        else if (out?.wholeReview?.round !== undefined && out.wholeReview.round !== 5)
          schedule.push(`${x} whole fable in round ${out.wholeReview.round}`);
        return;
      }
      const prev = rs[k - 1];
      if (
        e.model !== SCHEDULE[Number(e.round) - 1] &&
        !(e.model === "opus" && prev?.model === "opus" && prev.heavy.length >= 3)
      )
        schedule.push(`${x} r${e.round} ${e.model}`);
    });
  expectNone("schedule", schedule);

  // a Sonnet review after the first needs a heavy finding of the review before that the fixer did
  // not reject, a cross finding of another design or a measurement that changed the specification
  const reReview: string[] = [];
  for (const x of Object.keys(ev)) {
    let prev: { heavy: Finding[]; e: (typeof ev)[string][number]; rejected: number } | null = null;
    for (const e of ev[x] ?? []) {
      if (e.kind === "fix" && prev) prev.rejected += e.rejected;
      if (e.kind !== "review") continue;
      const crossOwed = Object.keys(ev)
        .flatMap((y) => reviewsOf(y))
        .some((r) => r.c.i < e.c.i && r.cross.some((f) => f.design === x && isHeavy(f)));
      const p = prev;
      const measureOwed =
        !!p &&
        calls.some(
          (k) =>
            k.i > p.e.c.i &&
            k.i < e.c.i &&
            new RegExp(`^apply measure ${x} g\\d+$`).test(k.label) &&
            (k.reply?.changed ?? []).some((y) => y === "specification" || y === "approach"),
        );
      if (
        p &&
        e.model === "sonnet" &&
        !crossOwed &&
        !measureOwed &&
        p.heavy.filter((f) => f.kind !== "suggestion").length - p.rejected <= 0
      )
        reReview.push(`${x} ${e.c.label} after ${tag(p.e)}`);
      prev = { heavy: e.heavy, e, rejected: 0 };
    }
  }
  expectNone("reReviewOnlyForAcceptedFix", reReview);

  expectNone(
    "everyDesignFable",
    Object.keys(ev).filter((x) => !reviewsOf(x).some((e) => e.model === "fable" && e.c.reply)),
  );

  // the designs meet for the whole review after every review of their rounds before it, and again
  // before the units writer after every fix of their round 5
  const meeting: string[] = [];
  const whole = calls.find((c) => c.label === "whole review fable");
  const writeU = calls.find((c) => c.label === `write ${run.U}`);
  for (const c of calls) {
    const m = /^(review|fix) ([A-Z]) r(\d+)/.exec(c.label);
    if (!m || m[2] === run.U) continue;
    if (whole && m[1] === "review" && +(m[3] ?? 0) < 5 && c.end > whole.start)
      meeting.push(`${c.label} ends after the whole review starts`);
    if (writeU && m[1] === "fix" && +(m[3] ?? 0) === 5 && c.end > writeU.start)
      meeting.push(`${c.label} ends after write ${run.U} starts`);
  }
  expectNone("meetingPoints", meeting);

  // every design written has Sonnet at r1, Opus at r3 and Fable at its round 5, in that order
  const mandatory: string[] = [];
  for (const x of allWritten) {
    const mine = reviews.filter((r) => r.letters.includes(x));
    const of = (n: number) => mine.find((r) => r.round === n);
    for (const [n, model] of [
      [1, "sonnet"],
      [3, "opus"],
      [5, "fable"],
    ] as const)
      if (of(n)?.model !== model) mandatory.push(`${x} r${n} ${of(n)?.model ?? "missing"}`);
    const order = mine.map((r) => r.round);
    if (order.some((n, k) => k && n <= (order[k - 1] ?? 0)))
      mandatory.push(`${x} rounds out of order ${order.join()}`);
    for (const r of mine)
      if (r.model !== SCHEDULE[r.round - 1] && !(r.round === 4 && r.model === "opus"))
        mandatory.push(`${x} r${r.round} ${r.model}`);
  }
  expectNone("mandatoryRounds", mandatory);

  const uBad: string[] = [];
  if (writeU && whole && writeU.i < whole.i) uBad.push("write U before the whole review");
  if (writeU)
    for (const c of calls)
      if (/^fix (\S+) r5$/.test(c.label) && letter(c.label) !== run.U && c.i > writeU.i)
        uBad.push(`${c.label} after write U`);
  expectNone("uAfterWholeAndFixes", uBad);

  // the Opus of round 3 with 3 or more heavy findings is followed by Opus at round 4, else not
  const second: string[] = [];
  for (const rv of reviews.filter((r) => r.model === "opus" && r.round === 3 && r.c.reply)) {
    const x = rv.letters[0] ?? "";
    const n4 = reviews.find((r) => r.letters.includes(x) && r.round === 4);
    const n = rv.findings.filter((f) => f.design === x && isHeavy(f)).length;
    if (n >= 3 !== (n4?.model === "opus"))
      second.push(`${x}: r3 heavy ${n}, r4 ${n4?.model ?? "none"}`);
  }
  expectNone("secondOpusExact", second);
}

/** Each finding reaches its fixer, and the fixer's resolutions lead to the next review. */
function expectFindings(run: DesignRun): void {
  const { calls, out } = run;
  const { letter, written, allWritten, reviews } = facts(run);
  const heavyFor = (rv: Review, x: string) =>
    rv.findings.filter((f) => f.design === x && isHeavy(f));

  // a Sonnet review after the first needs a heavy finding naming the design, from any review, that
  // its fixer did not reject; such a fix is reviewed at the next round, or decided at the cap
  const reBad: string[] = [];
  const nextBad: string[] = [];
  for (const x of allWritten) {
    let queued: Array<Finding & { id: string }> = [];
    let net = 0;
    let fixRound: number | null = null;
    let seen = 0;
    let lastIdx = -1;
    for (const [idx, c] of calls.entries()) {
      const rv = reviews.find((r) => r.c === c);
      if (rv?.letters.includes(x)) {
        const owedByMeasure = calls.some(
          (k, ki) =>
            ki > lastIdx &&
            ki < idx &&
            new RegExp(`^apply measure ${x} g\\d+$`).test(k.label) &&
            (k.reply?.changed ?? []).some((y) => y === "specification" || y === "approach"),
        );
        if (seen++ && rv.model === "sonnet" && net <= 0 && !owedByMeasure)
          reBad.push(`${x} ${c.label}`);
        lastIdx = idx;
        if (fixRound !== null && rv.round !== fixRound + 1)
          nextBad.push(`${x}: fix r${fixRound} then ${c.label} (round ${rv.round})`);
        net = 0;
        fixRound = null;
      }
      if (rv) queued.push(...heavyFor(rv, x));
      const f = /^fix (\S+) r(\d+)$/.exec(c.label);
      if (f?.[1] === x) {
        const again = calls.find((k) => k.label === `${c.label} classify`);
        const rejected = (id: string) =>
          [c, again].some((k) =>
            (k?.reply?.resolutions ?? []).some((r) => r.id === id && r.resolution === "rejected"),
          );
        const accepted = queued.filter((q) => !rejected(q.id)).length;
        net += accepted;
        if (accepted) fixRound = +(f[2] ?? 0);
        queued = [];
      }
    }
    if (fixRound !== null) {
      const decided = calls.some(
        (c) =>
          new RegExp(`^decide ${x} \\d+$`).test(c.label) &&
          c.prompt.includes(`Question from design ${x} (afterCap)`),
      );
      if (fixRound < 8 || !decided)
        nextBad.push(
          `${x}: fix r${fixRound} never reviewed${decided ? "" : " and not decided as afterCap"}`,
        );
    }
  }
  expectNone("reReviewAnyOrigin", reBad);
  expectNone("fixedIsReviewedNext", nextBad);

  const reach: string[] = [];
  for (const rv of reviews)
    for (const f of rv.findings.filter(isHeavy)) {
      if (!written(rv.c.i).includes(f.design)) continue;
      if (!calls.some((c) => c.i > rv.c.i && new RegExp(`^fix ${f.design} r\\d+$`).test(c.label)))
        reach.push(`${f.id} (${f.design}) of ${rv.c.label} reaches no fix of ${f.design}`);
    }
  expectNone("everyHeavyReachesItsFixer", reach);

  // a fix reply that leaves ids out gets exactly one classify call for them; an id left out of both
  // replies is unclassified and reaches the next review as such
  const ids = (p: string) => [
    ...new Set([...p.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1] ?? "")),
  ];
  const classify: string[] = [];
  const unclassified: string[] = [];
  for (const c of calls.filter((k) => /^fix \S+ r\d+$/.test(k.label))) {
    const x = letter(c.label) ?? "";
    const family = (k: Call | undefined) =>
      k
        ? calls.filter(
            (y) =>
              y === k ||
              (y.label.startsWith(`${k.label} `) &&
                /^( (asked|retry|reread))+$/.test(y.label.slice(k.label.length))),
          )
        : [];
    const answered = (k: Call | undefined) =>
      new Set(
        family(k).flatMap((y) =>
          (y.reply?.resolutions ?? []).filter((r) => r.evidence).map((r) => r.id),
        ),
      );
    const given = ids(c.prompt.split("\nThe adviser answered")[0]?.split('\nIn "reads"')[0] ?? "");
    const missing = given.filter((id) => !answered(c).has(id));
    const again = calls.filter((k) => k.label === `${c.label} classify`);
    if (missing.length && again.length !== 1)
      classify.push(`${c.label}: ${again.length} classify calls for ${missing.join()}`);
    if (!missing.length && again.length)
      classify.push(`${c.label}: classify call with nothing missing`);
    if (again[0] && ids(again[0].prompt).sort().join() !== [...missing].sort().join())
      classify.push(
        `${c.label} classify asks ${ids(again[0].prompt).join()} for missing ${missing.join()}`,
      );
    const still = missing.filter((id) => !answered(again[0]).has(id));
    const recorded = (out?.designs?.find((d) => d.letter === x)?.unclassified ?? []).map(
      (u) => u.id,
    );
    for (const id of given)
      if (still.includes(id) !== recorded.includes(id))
        unclassified.push(
          `${id}: ${still.includes(id) ? "unanswered but not" : "answered but"} recorded as unclassified`,
        );
    const next = calls.find(
      (k) => k.i > c.i && reviews.some((r) => r.c === k && r.letters.includes(x)),
    );
    const round = +(/r(\d+)$/.exec(c.label)?.[1] ?? 0);
    for (const id of still) {
      if (round >= 8) continue;
      const rv = next && reviews.find((r) => r.c === next);
      if (!next || !rv) unclassified.push(`${id}: no review after it`);
      else if (!new RegExp(`"id":"${id}"[^}]*"resolution":"unclassified"`).test(next.prompt))
        unclassified.push(`${id}: ${next.label} does not get it as unclassified`);
      else if (rv.round !== round + 1)
        unclassified.push(`${id}: next review of ${x} is round ${rv.round}, not the next round`);
    }
  }
  expectNone("classifyOnlyForMissing", classify);
  expectNone("unclassifiedNeverFixed", unclassified);

  const disputed: string[] = [];
  for (const rv of reviews)
    for (const p of rv.c.reply?.previous ?? [])
      if (p.state === "rejection-disputed") {
        const owner =
          rv.letters.find((x) => p.id.startsWith(x) || p.id.includes(`whole${x}`)) ?? rv.letters[0];
        const d = out?.designs?.find((s) => s.letter === owner);
        if (!d?.disputedRejections?.some((e) => e.id === p.id))
          disputed.push(`${p.id} not recorded on ${owner}`);
      }
  expectNone("disputedRecorded", disputed);
}

/**
 * Every check that holds for each run of the design round.
 *
 * @param run - the finished run
 */
export function expectEveryDesignCheck(run: DesignRun): void {
  expect(run.error).toBeNull();
  expectRuntimeClean(run.rt);
  expectNone("everyNullRetried", nullsRetriedOnce(run.calls));
  expectSchedule(run);
  expectFindings(run);
  expectDecisions(run);
  expectReading(run);
}

/**
 * An Opus review with 3 or more heavy findings is followed by another Opus review.
 *
 * @param run - the finished run
 */
export function expectSecondOpus(run: DesignRun): void {
  const { reviewsOf, tag } = events(run);
  const bad: string[] = [];
  for (const x of run.out?.designs?.map((d) => d.letter) ?? [])
    reviewsOf(x).forEach((e, k, rs) => {
      const next = rs[k + 1];
      if (e.model === "opus" && e.heavy.length >= 3 && next?.model !== "opus")
        bad.push(`${x}: ${tag(e)} then ${next ? tag(next) : "nothing"}`);
    });
  expectNone("secondOpus", bad);
}

/**
 * A finding that names another design is followed by a fix call of that design.
 *
 * @param run - the finished run
 */
export function expectCrossRouted(run: DesignRun): void {
  const { calls } = run;
  const { letter } = facts(run);
  const { reviewsOf } = events(run);
  const bad: string[] = [];
  for (const x of run.out?.designs?.map((d) => d.letter) ?? [])
    for (const e of reviewsOf(x))
      for (const f of e.cross) {
        const fixes = calls.filter((c) => c.i > e.c.i && c.label.startsWith("fix "));
        if (!fixes.some((c) => letter(c.label) === f.design))
          bad.push(`${f.design} named in ${e.c.label}, fixed by ${fixes[0]?.label ?? "nobody"}`);
      }
  expectNone("crossRouted", bad);
}

/**
 * The writer of A asks again after the advice, as often as maxAskRounds allows (2 by default).
 *
 * @param run - the finished run
 */
export function expectAskRounds(run: DesignRun): void {
  const asks = run.calls.filter((c) => /^ask A \d+$/.test(c.label)).length;
  expect(asks).toBe(run.args.maxAskRounds ?? 2);
}

/**
 * A decision that the agent did not append is appended by the runner, provisionally.
 *
 * @param run - the finished run
 */
export function expectRunnerAppends(run: DesignRun): void {
  expect(run.calls.filter((c) => c.label === "ledger A 1")).toHaveLength(1);
  const d = run.out?.decisions?.find((x) => x.design === "A");
  expect(d?.ledger).toBeString();
  expect(d?.provisional).toBe(true);
}
