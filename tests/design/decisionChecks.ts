// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expectNone } from "../support/checks.ts";
import type { Call } from "../support/runtime.ts";
import { facts, norm } from "./facts.ts";
import type { DesignRun } from "./support.ts";

/** The decision agent, its record and the questions it answers. */
function expectDecided(run: DesignRun): void {
  const { calls, out, args } = run;
  const { allWritten, reviews } = facts(run);
  const decideCalls = calls.filter((c) => /^decide \S+ \d+$/.test(c.label));
  // an append to the decision record is a decision agent whose reply carries "ledger", or a runner
  const keyOf = (label: string) => /^(?:decide|ledger) (\S+ \d+)/.exec(label)?.[1];
  const ledgers = calls.filter((c) =>
    c.label.startsWith("ledger ")
      ? !!c.reply
      : c.label.startsWith("decide ") && !!c.reply?.ledger?.entry,
  );
  const ledgerOf = (label: string) => ledgers.filter((l) => keyOf(l.label) === keyOf(label)).at(-1);
  const outputOf = (l: Call | undefined) =>
    l?.label.startsWith("ledger ") ? l.reply : l?.reply?.ledger;
  const entryOf = (l: Call) => String(outputOf(l)?.["entry"]);
  const qOf = (c: Call) => /Question from design (\S+) \((\w+)\): (.*)/.exec(c.prompt) ?? [];
  const decisions = out?.decisions ?? [];

  // nothing but "impossible" asks the owner to act, and it is the first key after the version
  expectNone("noOwnerQuestions", [
    ...(out && "ownerQuestions" in out ? ["the result has ownerQuestions"] : []),
    ...(out && Object.keys(out)[1] !== "impossible"
      ? [`second key is ${Object.keys(out)[1]}`]
      : []),
    ...(out?.designs ?? [])
      .filter((d) => "openQuestions" in d)
      .map((d) => `${d.letter} has openQuestions`),
    ...decisions
      .filter((d) => !["decided", "impossible"].includes(d.outcome))
      .map((d) => `${d.id} outcome ${d.outcome}`),
    ...(out?.impossible ?? [])
      .filter((e) => !decisions.some((d) => d.outcome === "impossible" && d.question === e.feature))
      .map((e) => `impossible "${e.feature}" is no impossible decision`),
    ...((out?.unrouted ?? []).length ? ["unrouted findings left undecided"] : []),
  ]);

  // a question is decided by one Opus call and appended once; a superseded entry does not count
  const once: string[] = [];
  const seenQ = new Map<string, string>();
  for (const c of decideCalls) {
    const k = norm(qOf(c)[3]);
    if (seenQ.has(k)) once.push(`"${qOf(c)[3]}" decided by ${seenQ.get(k)} and ${c.label}`);
    seenQ.set(k, c.label);
    const lg = new Set(
      ledgers
        .filter((l) => keyOf(l.label) === keyOf(c.label))
        .map(entryOf)
        .filter((e) => !run.superseded.has(e)),
    );
    if (lg.size !== 1) once.push(`${c.label}: ${lg.size} appends`);
  }
  const appended = new Set(ledgers.map(entryOf).filter((e) => !run.superseded.has(e))).size;
  if (appended !== decideCalls.length)
    once.push(`${appended} appends for ${decideCalls.length} decisions`);
  expectNone("oneDecisionPerQuestion", once);

  // each open question is decided, and each decision is applied by "fix X r<N> decisions" of each
  // live target after its entry
  const applied: string[] = [];
  for (const c of calls.filter(
    (k) => k.reply?.openQuestions?.length && /^(write|fix|apply measure) /.test(k.label),
  ))
    for (const q of c.reply?.openQuestions ?? [])
      if (!decisions.some((d) => norm(d.question) === norm(q.title)))
        applied.push(`"${q.title}" not decided`);
  for (const d of decisions) {
    if (d.kind === "failure") continue;
    const targets = d.outcome === "impossible" ? d.designs : [d.design, ...(d.designs ?? [])];
    for (const x of new Set(targets)) {
      if (!allWritten.includes(x)) continue;
      const dcall = decideCalls.find((c) => norm(qOf(c)[3]) === norm(d.question));
      const lg = dcall && ledgerOf(dcall.label);
      const apply = calls.find(
        (c) =>
          new RegExp(`^fix ${x} r\\d+ decisions$`).test(c.label) &&
          c.prompt.includes(`"id":"${d.id}"`) &&
          (!lg || c.i > lg.i),
      );
      if (!apply && (d.designs.includes(x) || d.design === x))
        applied.push(`${d.id} not applied to ${x}`);
    }
  }
  expectNone("everyQuestionDecidedAndApplied", applied);

  // a verified "impossible" is listed, an unverified one is a provisional decision to keep it
  const impossible: string[] = [];
  for (const c of calls.filter(
    (k) => k.label.startsWith("decide ") && k.reply?.outcome === "impossible",
  )) {
    const ok = outputOf(ledgerOf(c.label))?.ok === true;
    const d = decisions.find((x) => norm(x.question) === norm(qOf(c)[3]));
    if (!d) {
      impossible.push(`${c.label}: no decision`);
      continue;
    }
    if (
      ok &&
      (d.outcome !== "impossible" || !(out?.impossible ?? []).some((e) => e.feature === d.question))
    )
      impossible.push(`${d.id}: verified impossibility not listed`);
    if (
      !ok &&
      (d.outcome === "impossible" || !d.provisional || !d.decision.startsWith("Keep the feature"))
    )
      impossible.push(
        `${d.id}: unverified impossibility accepted (${d.outcome}, provisional ${d.provisional})`,
      );
  }
  expectNone("impossibleOnlyVerified", impossible);

  // after an impossible decision every design outside its targets is still reviewed and settles
  const part: string[] = [];
  for (const e of out?.impossible ?? []) {
    const dcall = decideCalls.find((c) => norm(qOf(c)[3]) === norm(e.feature));
    const lg = dcall && ledgerOf(dcall.label);
    for (const x of allWritten) {
      if (e.removedFrom.includes(x)) {
        if (
          !calls.some(
            (c) =>
              new RegExp(`^fix ${x} r\\d+ decisions$`).test(c.label) &&
              c.prompt.includes('"outcome":"impossible"'),
          )
        )
          part.push(`${x}: removal not applied`);
        continue;
      }
      const later = reviews.filter(
        (r) =>
          r.letters.includes(x) &&
          r.c.i > (lg?.i ?? 0) &&
          r.c.label.startsWith("review ") &&
          r.c.reply,
      );
      if (!later.length) part.push(`${x} not reviewed after the impossible decision`);
      if (!out?.designs?.find((d) => d.letter === x)?.settled) part.push(`${x} did not settle`);
    }
  }
  expectNone("impossibleStopsOnlyItsPart", part);

  // a write, review or fix call with no answer is run once more; when that fails too, a decision of
  // kind failure names the label
  const failure: string[] = [];
  for (const c of calls.filter(
    (k) =>
      k.reply === null &&
      !/retry/.test(k.label) &&
      /^(write|review|whole review|fix) /.test(k.label) &&
      !k.label.endsWith(" classify"),
  )) {
    const r = calls.filter((k) => k.label === `${c.label} retry` && k.i > c.i);
    const retry = r[0];
    if (r.length !== 1 || !retry) {
      failure.push(`${c.label}: ${r.length} retries`);
      continue;
    }
    if (
      retry.reply === null &&
      !decideCalls.some(
        (k) => k.i > retry.i && /\(failure\)/.test(k.prompt) && k.prompt.includes(`"${c.label}"`),
      ) &&
      !decisions.some((d) => d.kind === "failure" && d.question.includes(`"${c.label}"`))
    )
      failure.push(`${c.label}: failed twice and not decided`);
  }
  expectNone("failureRetriedThenDecided", failure);

  // a decision with an important kind, a provisional one or an approval answered no is in
  // reportAfterwards with that reason, and no other decision is
  const report: string[] = [];
  for (const d of decisions) {
    const want = [
      ...(d.provisional ? ["provisional"] : []),
      ...(d.importantKind ? ["important kind"] : []),
      ...(d.approval === "no" ? ["approval no"] : []),
    ];
    const got = (out?.reportAfterwards ?? []).find((x) => x.id === d.id);
    if (want.length && !got) report.push(`${d.id} not in reportAfterwards`);
    if (!want.length && got) report.push(`${d.id} in reportAfterwards without a reason`);
    if (got && JSON.stringify(got.reportAfterwards) !== JSON.stringify(want))
      report.push(
        `${d.id} reasons ${JSON.stringify(got.reportAfterwards)} want ${JSON.stringify(want)}`,
      );
  }
  expectNone("reportListed", report);

  // an answer whose form does not fit its question is asked once more as "<label> form"
  const form: string[] = [];
  for (const c of decideCalls) {
    const r = c.reply;
    const bad =
      !!r &&
      ["decided", "impossible"].includes(r.outcome ?? "") &&
      ((r.questionKind === "approval" && !["yes", "no"].includes(r.approval ?? "")) ||
        (r.questionKind === "method" && (r.options ?? []).length < 2));
    const has = calls.some((k) => k.label === `${c.label} form`);
    if (bad !== has) form.push(`${c.label}: bad form ${bad}, retried ${has}`);
  }
  expectNone("formRetried", form);

  // an Opus decision with no basis, or a provisional one, is decided again by Fable
  const fable: string[] = [];
  for (const c of decideCalls) {
    const r = c.reply;
    const want =
      !!r &&
      ((r.citations ?? []).length + (r.measurements ?? []).length === 0 || r.provisional === true);
    const has = calls.some((k) => k.label === `${c.label} fable`);
    if (want !== has) fable.push(`${c.label}: fable ${has ? "called" : "missing"}`);
  }
  expectNone("fableWhenNoBasis", fable);

  // "advice" is followed by an adviser call and a new round; "measure" by a measure call and a new
  // round, or under skipMeasure by a provisional decision that carries the requests
  const outcomes: string[] = [];
  for (const c of calls.filter(
    (k) =>
      /^decide \S+ \d+( round\d)?$/.test(k.label) &&
      ["advice", "measure"].includes(k.reply?.outcome ?? ""),
  )) {
    const [, x, n] = /^decide (\S+) (\d+)/.exec(c.label) ?? [];
    const nextRound = calls.find(
      (k) => k.i > c.i && new RegExp(`^decide ${x} ${n} round\\d$`).test(k.label),
    );
    if (!nextRound) outcomes.push(`${c.label}: no next round`);
    const between = calls.filter((k) => k.i > c.i && (!nextRound || k.i < nextRound.i));
    if (c.reply?.outcome === "advice" && !between.some((k) => k.label.startsWith("ask ")))
      outcomes.push(`${c.label}: no adviser call`);
    if (c.reply?.outcome === "measure") {
      const m = between.some((k) => k.label === `measure ${x} decide${n}`);
      if (args.skipMeasure ? m : !m)
        outcomes.push(`${c.label}: measure call ${m ? "made" : "missing"}`);
      const d = decisions.find((e) => norm(e.question) === norm(qOf(c)[3]));
      if (args.skipMeasure && !(d?.provisional && d.measureRequests?.length))
        outcomes.push(`${c.label}: not provisional with its requests`);
    }
  }
  expectNone("decideOutcomesServed", outcomes);
}

/** The adviser: who answers an ask, where the advice goes and that it decides nothing. */
function expectAdvised(run: DesignRun): void {
  const { calls, out, args } = run;
  const { letter } = facts(run);
  const asks = calls.filter((c) => /^ask \S+ \d+$/.test(c.label));
  const designerCall = (c: Call) =>
    /^(write|fix|apply measure) /.test(c.label) && !c.label.startsWith("fix units.json");

  // every ask gets one adviser call (Opus, or Fable for a question the designer asked before), then
  // the designer continues with "... asked"; the asks of a reply past maxAskRounds are not served
  const served: string[] = [];
  const seenAsk = new Set<string>();
  let used = 0;
  const lastRound = (c: Call) =>
    c.label.endsWith(" asked") &&
    calls.filter((k) => k.i <= c.i && k.label === c.label).length >=
      (args.maxAskRounds ?? Infinity);
  for (const c of calls.filter((k) => designerCall(k) && k.reply?.asks?.length && !lastRound(k))) {
    const x = letter(c.label);
    for (const a of c.reply?.asks ?? []) {
      const ad = asks.find(
        (k, idx) => idx >= used && k.i > c.i && k.prompt.includes(`Question: ${a.question}`),
      );
      if (!ad) {
        served.push(`${c.label}: "${a.question}" not served`);
        continue;
      }
      used = asks.indexOf(ad) + 1;
      const key = `${x}|${a.question}`;
      if (ad.model !== (seenAsk.has(key) ? "fable" : "opus"))
        served.push(`${ad.label}: ${ad.model} for "${a.question}"`);
      seenAsk.add(key);
      const next = calls.find(
        (k) => k.i > ad.i && letter(k.label) === x && k.label.endsWith(" asked"),
      );
      if (!next?.prompt.includes(JSON.stringify(a.question)))
        served.push(`${ad.label}: the advice does not return to ${x}`);
    }
  }
  if (out && out.advice?.calls !== asks.length)
    served.push(`advice.calls ${out.advice?.calls}, ask calls ${asks.length}`);
  for (const [k, ad] of asks.entries())
    if (out?.advice?.entries[k]?.model !== ad.model) served.push(`advice entry ${k} model`);
  expectNone("askServed", served);

  expectNone(
    "adviserDecidesNothing",
    asks.flatMap((ad) =>
      (out?.decisions ?? [])
        .filter((d) => ad.reply && d.decision === ad.reply.advice)
        .map((d) => `${d.id} is the advice of ${ad.label}`),
    ),
  );

  // a reply that asks is followed by the adviser call, and not by a reading check or a reread of it
  const first: string[] = [];
  for (const c of calls.filter(
    (k) =>
      k.reply?.asks?.length &&
      /^(write|fix|apply measure) /.test(k.label) &&
      !k.label.endsWith(" asked"),
  )) {
    const x = /^(?:write|fix|apply measure) (\w+)/.exec(c.label)?.[1];
    if (!calls.some((k) => new RegExp(`^ask ${x} \\d+$`).test(k.label) && k.start > c.end))
      first.push(`${c.label}: the ask was not served`);
    if (calls.some((k) => k.label === `${c.label} reread`))
      first.push(`${c.label}: reread before the ask was served`);
  }
  expectNone("askServedFirst", first);

  // every adviser call is followed by one call that appends it to ADVICE.md
  expectNone(
    "adviceLogged",
    asks.flatMap((c) => {
      const [, x, n] = /^ask (\w+) (\d+)$/.exec(c.label) ?? [];
      const logged = calls.filter((k) => k.label === `advicelog ${x} ${n}` && k.start > c.end);
      return logged.length === 1 ? [] : [`${c.label}: ${logged.length} log calls`];
    }),
  );
}

/** The measurement gate and the reconciler. */
function expectMeasured(run: DesignRun): void {
  const { calls, out, args } = run;
  const gate = calls.filter((c) => /^measure [A-Z] g\d+$/.test(c.label) && c.reply);
  const designOf = (c: Call) => /^measure (\w)/.exec(c.label)?.[1] ?? "";

  // a pass that answered something is followed by another pass of the same design
  const settled: string[] = [];
  if (!args.skipMeasure && !args.measureLoopMax)
    for (const c of gate) {
      const [, x, n] = /^measure (\w) g(\d+)$/.exec(c.label) ?? [];
      if (
        (c.reply?.answered ?? 0) > 0 &&
        !calls.some((k) => k.label === `measure ${x} g${Number(n) + 1}`)
      )
        settled.push(`${c.label}: answered, no further pass`);
    }
  expectNone("measureSettled", settled);

  // a request that needs another environment or could not run is decided provisionally and listed
  const unmeasurable: string[] = [];
  for (const c of gate)
    for (const r of c.reply?.notMeasured ?? []) {
      const d = (out?.decisions ?? []).find(
        (y) =>
          y.kind === "unmeasurable" &&
          y.question.includes(`Request ${r.id} of design ${designOf(c)} `),
      );
      if (!d) unmeasurable.push(`${c.label}: ${r.id} not decided`);
      else {
        if (!d.provisional) unmeasurable.push(`${d.id} not provisional`);
        if (!(out?.reportAfterwards ?? []).some((y) => y.id === d.id))
          unmeasurable.push(`${d.id} not in reportAfterwards`);
      }
    }
  expectNone("unmeasurableDecided", unmeasurable);

  // the handout call runs once when a request came back with handout true; the report lists
  // exactly those requests
  const handout: string[] = [];
  const handedOut = gate.flatMap((c) =>
    (c.reply?.notMeasured ?? []).filter((r) => r.handout).map((r) => `${designOf(c)}:${r.id}`),
  );
  const hoCalls = calls.filter((c) => c.label === "handout").length;
  if (hoCalls !== (handedOut.length && !args.skipMeasure ? 1 : 0))
    handout.push(`${hoCalls} handout calls for ${handedOut.length} requests`);
  const listed = (out?.handout ?? []).map((r) => `${r.design}:${r.id}`);
  for (const k of handedOut) if (!listed.includes(k)) handout.push(`${k} not in handout`);
  for (const k of listed)
    if (!handedOut.includes(k)) handout.push(`${k} in handout without handout true`);
  expectNone("handoutOnlyWhenTrue", handout);

  // a result that changed the specification or the approach is reviewed in the next round
  const spec: string[] = [];
  for (const c of calls.filter((k) => /^apply measure [A-Z] g\d+$/.test(k.label) && k.reply)) {
    const x = /^apply measure (\w)/.exec(c.label)?.[1];
    const changed = (c.reply?.changed ?? []).some((y) => y === "specification" || y === "approach");
    const roundOf = (k: Call) => Number(/ r(\d+)/.exec(k.label)?.[1] ?? 5);
    const own = calls.filter(
      (k) => /^review \w+ r\d+/.test(k.label) && k.label.startsWith(`review ${x} `),
    );
    const before = own.filter((k) => k.end <= c.start);
    const after = own.filter((k) => k.start >= c.end);
    if (!before.length || !after.length) continue;
    const a = Math.max(...before.map(roundOf));
    const b = Math.min(...after.map(roundOf));
    if (changed && b !== a + 1)
      spec.push(
        `${c.label}: changed the specification, next review is round ${b} after round ${a}`,
      );
  }
  expectNone("reviewAfterSpecChange", spec);

  // the reconciler runs once, after the writers and before the first review, when two or more
  // designs were written; each item is decided as a "shared" question and its designs are fixed
  const rc: string[] = [];
  const rcCalls = calls.filter((c) => c.label === "reconcile");
  const writers = calls.filter((c) => /^write [A-Z] /.test(c.label) && c.label[6] !== run.U);
  const firstReview = calls.find((c) => /^review [A-Z] r1 /.test(c.label));
  const n = args.skipWrite ? args.designs.length : writers.length;
  if (rcCalls.length !== (n >= 2 ? 1 : 0))
    rc.push(`${rcCalls.length} reconcile calls for ${n} designs`);
  for (const c of rcCalls) {
    if (writers.some((w) => w.end > c.start)) rc.push("reconcile before a writer finished");
    if (firstReview && firstReview.start < c.end) rc.push("reconcile after the first review");
    for (const it of c.reply?.items ?? []) {
      const d = (out?.decisions ?? []).find(
        (y) => y.kind === "shared" && y.question.includes(`Shared item "${it.name}"`),
      );
      if (!d) rc.push(`${it.name}: not decided`);
      else
        for (const x of d.designs)
          if (!calls.some((k) => new RegExp(`^fix ${x} r\\d+ decisions$`).test(k.label)))
            rc.push(`${it.name}: design ${x} not fixed`);
    }
  }
  expectNone("reconcileEarly", rc);
}

/**
 * The checks of the decision agent, the adviser and the measurement for every run.
 *
 * @param run - the finished run
 */
export function expectDecisions(run: DesignRun): void {
  expectDecided(run);
  expectAdvised(run);
  expectMeasured(run);
}
