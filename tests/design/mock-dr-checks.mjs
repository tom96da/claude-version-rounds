// Extra checks of mock-dr.mjs for the review schedule, the second Opus review, the fixer's resolutions
// and the routing of findings.
// They read the calls of the harness only. Finding ids follow workflows/design.js: <letter>r<N>-<n> for a review of one
// design (whole<letter>r<N>-<n> for its Fable round) and whole<letters>r5-<n> for "whole review fable", production first.
const SCHEDULE = ["sonnet", "sonnet", "opus", "sonnet", "fable", "sonnet", "sonnet", "sonnet"];

// the reading list of a check, from the input of a runner or from the self check that an agent's prompt asks for
const readsExpected = (prompt) =>
  JSON.parse(/\{"expected": ?(\[.*?\]), ?"reads"/s.exec(prompt || "")?.[1] || "[]");

export function extraChecks({
  calls,
  out,
  U,
  letterOf,
  args = {},
  declaredPhases = [],
  superseded = new Set(),
}) {
  const results = [];
  const check = (name, bad) => results.push([name, !bad.length, bad.join(", ")]);
  // a place of the input as the prompts name it, resolved against the root
  const at = (p) => (p.startsWith("/") ? p : `${args.root}/${p}`);
  const pre = args.skipWrite ? (args.designs || []).map((d) => d.letter) : [];
  const written = (i) => [
    ...pre,
    ...calls
      .filter((c) => c.i < i && c.reply && c.label.startsWith("write "))
      .map((c) => letterOf(c.label)),
  ];
  const allWritten = [
    ...new Set([
      ...pre,
      ...calls.filter((c) => c.reply && c.label.startsWith("write ")).map((c) => letterOf(c.label)),
    ]),
  ];
  // every review as {letters it covers, round per letter, model, heavy findings with id and target}
  const reviews = [];
  for (const c of calls) {
    const m = /^review (\S+) r(\d+) (\S+)$/.exec(c.label);
    if (!m && c.label !== "whole review fable") continue;
    const letters = m ? [m[1]] : written(c.i);
    const prefix = m
      ? `${m[3] === "fable" ? "whole" : ""}${m[1]}r${m[2]}`
      : `whole${letters.join("")}r5`;
    const r = c.reply || { production: [], other: [] };
    const findings = [...r.production, ...r.other].map((f, k) => ({
      ...f,
      id: `${prefix}-${k + 1}`,
      design: f.design || (m ? m[1] : "plan"),
    }));
    reviews.push({ c, letters, round: m ? +m[2] : 5, model: m ? m[3] : "fable", findings });
  }
  const heavyFor = (rv, x) =>
    rv.findings.filter((f) => f.design === x && f.kind !== "suggestion" && f.score >= 6);

  // reReviewAnyOrigin: a Sonnet review after the first needs a heavy finding naming the design, from any review (its own,
  // another design's or the whole review), that the design's fixer did not reject. fixedIsReviewedNext: such a fix is
  // reviewed at the design's very next round, or it is past the cap and reaches ownerQuestions with afterCap.
  const reBad = [];
  const nextBad = [];
  for (const x of allWritten) {
    let queued = [];
    let net = 0;
    let fixRound = null;
    let seen = 0;
    let lastIdx = -1;
    for (const c of calls) {
      const rv = reviews.find((r) => r.c === c);
      if (rv && rv.letters.includes(x)) {
        // a measured result that changed the specification or the approach since the last review of x owes it a review
        const owedByMeasure = calls.some(
          (k) =>
            calls.indexOf(k) > lastIdx &&
            calls.indexOf(k) < calls.indexOf(c) &&
            new RegExp(`^apply measure ${x} g\\d+$`).test(k.label) &&
            (k.reply?.changed || []).some((y) => y === "specification" || y === "approach"),
        );
        if (seen++ && rv.model === "sonnet" && net <= 0 && !owedByMeasure)
          reBad.push(`${x} ${c.label}`);
        lastIdx = calls.indexOf(c);
        if (fixRound !== null && rv.round !== fixRound + 1)
          nextBad.push(`${x}: fix r${fixRound} then ${c.label} (round ${rv.round})`);
        net = 0;
        fixRound = null;
      }
      if (rv) queued.push(...heavyFor(rv, x));
      const f = /^fix (\S+) r(\d+)$/.exec(c.label);
      if (f && f[1] === x) {
        // rejections come from resolutions alone (main fix call and its classify call); a finding left
        // unclassified owes a review like a fixed one
        const again = calls.find((k) => k.label === `${c.label} classify`);
        const rej = (q) =>
          [c, again].some((k) =>
            (k?.reply?.resolutions || []).some((r) => r.id === q.id && r.resolution === "rejected"),
          );
        const accepted = queued.filter((q) => !rej(q)).length;
        net += accepted;
        if (accepted) fixRound = +f[2];
        queued = [];
      }
    }
    // owner, 2026-11-19: a fix left at the cap goes to the decision agent (no ownerQuestions any more)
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
  check("reReviewAnyOrigin", reBad);
  check("fixedIsReviewedNext", nextBad);

  // mandatoryRounds: every written design has Sonnet at r1, Opus at r3 and Fable at its round 5, in that order
  const mBad = [];
  for (const x of allWritten) {
    const mine = reviews.filter((r) => r.letters.includes(x));
    const at = (n) => mine.find((r) => r.round === n);
    for (const [n, model] of [
      [1, "sonnet"],
      [3, "opus"],
      [5, "fable"],
    ])
      if (at(n)?.model !== model) mBad.push(`${x} r${n} ${at(n)?.model || "missing"}`);
    const order = mine.map((r) => r.round);
    if (order.some((n, k) => k && n <= order[k - 1]))
      mBad.push(`${x} rounds out of order ${order.join()}`);
    for (const r of mine)
      if (r.model !== SCHEDULE[r.round - 1] && !(r.round === 4 && r.model === "opus"))
        mBad.push(`${x} r${r.round} ${r.model}`);
  }
  check("mandatoryRounds", mBad);

  // uAfterWholeAndFixes: U is written after the whole review of the others and after every fix of their round 5
  const uBad = [];
  const wU = calls.find((c) => c.label === `write ${U}`);
  const whole = calls.find((c) => c.label === "whole review fable");
  if (wU && whole && wU.i < whole.i) uBad.push("write U before the whole review");
  if (wU)
    for (const c of calls)
      if (/^fix (\S+) r5$/.test(c.label) && letterOf(c.label) !== U && c.i > wU.i)
        uBad.push(`${c.label} after write U`);
  check("uAfterWholeAndFixes", uBad);

  // secondOpusExact: the Opus of round 3 with 3 or more heavy findings of kind finding for its design is followed by Opus
  // at round 4, whatever the fixer did; with fewer, round 4 is not Opus
  const sBad = [];
  for (const rv of reviews.filter((r) => r.model === "opus" && r.round === 3 && r.c.reply)) {
    const x = rv.letters[0];
    const n4 = reviews.find((r) => r.letters.includes(x) && r.round === 4);
    const want = heavyFor(rv, x).length >= 3;
    if (want !== (n4?.model === "opus"))
      sBad.push(`${x}: r3 heavy ${heavyFor(rv, x).length}, r4 ${n4?.model || "none"}`);
  }
  check("secondOpusExact", sBad);

  // everyHeavyReachesItsFixer: a heavy finding naming a design written before the review (whole review included) is
  // followed by a fix call of that design
  const rBad = [];
  for (const rv of reviews)
    for (const f of rv.findings.filter((f) => f.kind !== "suggestion" && f.score >= 6)) {
      if (!written(rv.c.i).includes(f.design)) continue;
      const fix = calls.find(
        (c) => c.i > rv.c.i && new RegExp(`^fix ${f.design} r\\d+$`).test(c.label),
      );
      if (!fix) rBad.push(`${f.id} (${f.design}) of ${rv.c.label} reaches no fix of ${f.design}`);
    }
  check("everyHeavyReachesItsFixer", rBad);

  // classifyOnlyForMissing: a fix call whose reply leaves out ids of its prompt is followed by exactly one classify call
  // of the same design and round, whose prompt holds exactly the missing ids; a complete reply has no classify call
  // unclassifiedNeverFixed: an id missing from both replies is in the design's `unclassified`, reaches the next review
  // of the design with the resolution "unclassified" (when a round is left), and an id answered is not in `unclassified`
  const byText = (a, b) => a.localeCompare(b);
  const ids = (p) => [...new Set([...(p || "").matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]))];
  const cBad = [];
  const uBad2 = [];
  for (const c of calls.filter((k) => /^fix \S+ r\d+$/.test(k.label))) {
    const x = letterOf(c.label);
    // a call's answer includes its retry, reread and "asked" continuations
    const family = (k) =>
      k
        ? calls.filter(
            (x) =>
              x === k ||
              (x.label.startsWith(k.label + " ") &&
                /^( (asked|retry|reread))+$/.test(x.label.slice(k.label.length))),
          )
        : [];
    const answered = (k) =>
      new Set(
        family(k).flatMap((x) =>
          (x.reply?.resolutions || []).filter((r) => r.evidence).map((r) => r.id),
        ),
      );
    const given = ids(c.prompt.split("\nThe adviser answered")[0].split('\nIn "reads"')[0]);
    const missing = given.filter((id) => !answered(c).has(id));
    const again = calls.filter((k) => k.label === `${c.label} classify`);
    if (missing.length !== 0 && again.length !== 1)
      cBad.push(`${c.label}: ${again.length} classify calls for ${missing.join()}`);
    if (!missing.length && again.length)
      cBad.push(`${c.label}: classify call with nothing missing`);
    if (
      again.length === 1 &&
      ids(again[0].prompt).sort(byText).join() !== [...missing].sort(byText).join()
    )
      cBad.push(
        `${c.label} classify asks ${ids(again[0].prompt).join()} for missing ${missing.join()}`,
      );
    const still = missing.filter((id) => !answered(again[0]).has(id));
    const recorded = (out?.designs?.find((d) => d.letter === x)?.unclassified || []).map(
      (u) => u.id,
    );
    for (const id of given) {
      if (still.includes(id) !== recorded.includes(id))
        uBad2.push(
          `${id}: ${still.includes(id) ? "unanswered but not" : "answered but"} recorded as unclassified`,
        );
    }
    const next = calls.find(
      (k) => k.i > c.i && reviews.some((r) => r.c === k && r.letters.includes(x)),
    );
    const round = +/r(\d+)$/.exec(c.label)[1];
    for (const id of still) {
      const rv = next && reviews.find((r) => r.c === next);
      if (round >= 8) continue;
      if (!next) uBad2.push(`${id}: no review after it`);
      else if (!new RegExp(`"id":"${id}"[^}]*"resolution":"unclassified"`).test(next.prompt))
        uBad2.push(`${id}: ${next.label} does not get it as unclassified`);
      else if (rv.round !== round + 1)
        uBad2.push(`${id}: next review of ${x} is round ${rv.round}, not the next round`);
    }
  }
  check("classifyOnlyForMissing", cBad);
  check("unclassifiedNeverFixed", uBad2);

  // disputedRecorded: a previous finding a reviewer marked rejection-disputed shows in the design's disputedRejections
  const dBad = [];
  for (const rv of reviews)
    for (const p of rv.c.reply?.previous || [])
      if (p.state === "rejection-disputed") {
        const owner =
          rv.letters.find((x) => p.id.startsWith(x) || p.id.includes(`whole${x}`)) || rv.letters[0];
        const d = out?.designs?.find((s) => s.letter === owner);
        if (!d?.disputedRejections?.some((e) => e.id === p.id))
          dBad.push(`${p.id} not recorded on ${owner}`);
      }
  check("disputedRecorded", dBad);
  // ---------- the decision agent (owner, 2026-11-19) ----------
  const decideCalls = calls.filter((c) => /^decide \S+ \d+$/.test(c.label));
  // the appends to the decision record: a decision agent whose reply carries "ledger", or the runner after it
  const keyOf = (label) => (/^(?:decide|ledger) (\S+ \d+)/.exec(label) || [])[1];
  const ledgers = calls.filter((c) =>
    c.label.startsWith("ledger ")
      ? c.reply
      : c.label.startsWith("decide ") && c.reply?.ledger?.entry,
  );
  const ledgerOf = (label) => ledgers.filter((l) => keyOf(l.label) === keyOf(label)).at(-1);
  const entryOf = (l) => (l.label.startsWith("ledger ") ? l.reply : l.reply.ledger).entry;
  const verifiedBy = (l) =>
    (l?.label.startsWith("ledger ") ? l.reply : l?.reply.ledger)?.ok === true;
  const qOf = (c) => /Question from design (\S+) \((\w+)\): (.*)/.exec(c.prompt) || [];
  const norm = (t) => String(t).trim().replace(/\s+/g, " ").toLowerCase();

  // noOwnerQuestions: nothing but `impossible` asks the owner to act; it is the first key after version
  check("noOwnerQuestions", [
    ...(out && "ownerQuestions" in out ? ["the result has ownerQuestions"] : []),
    ...(out && Object.keys(out)[1] !== "impossible"
      ? [`second key is ${Object.keys(out)[1]}`]
      : []),
    ...(out?.designs || [])
      .filter((d) => "openQuestions" in d)
      .map((d) => `${d.letter} has openQuestions`),
    ...(out?.decisions || [])
      .filter((d) => !["decided", "impossible"].includes(d.outcome))
      .map((d) => `${d.id} outcome ${d.outcome}`),
    ...(out?.impossible || [])
      .filter(
        (e) =>
          !(out.decisions || []).some(
            (d) => d.outcome === "impossible" && d.question === e.feature,
          ),
      )
      .map((e) => `impossible "${e.feature}" is no impossible decision`),
    ...((out?.unrouted || []).length ? ["unrouted findings left undecided"] : []),
  ]);

  // oneDecisionPerQuestion: a question text is decided by one Opus call, and appended once, by the decision agent or
  // by the runner when the agent did not
  const qBad = [];
  const seenQ = new Map();
  for (const c of decideCalls) {
    const k = norm(qOf(c)[3]);
    if (seenQ.has(k)) qBad.push(`"${qOf(c)[3]}" decided by ${seenQ.get(k)} and ${c.label}`);
    seenQ.set(k, c.label);
    // an entry that a later one superseded does not count
    const lg = new Set(
      ledgers
        .filter((l) => keyOf(l.label) === keyOf(c.label))
        .map(entryOf)
        .filter((e) => !superseded.has(e)),
    );
    if (lg.size !== 1) qBad.push(`${c.label}: ${lg.size} appends`);
  }
  const appended = new Set(ledgers.map(entryOf).filter((e) => !superseded.has(e))).size;
  if (appended !== decideCalls.length)
    qBad.push(`${appended} appends for ${decideCalls.length} decisions`);
  check("oneDecisionPerQuestion", qBad);

  // everyQuestionDecidedAndApplied: each open question of a reply is decided (or gets an earlier decision), and every
  // decision that is not a failure is applied by a "fix X r<N> decisions" call of each live target after its ledger
  const aBad = [];
  const asked = calls.filter(
    (c) => c.reply?.openQuestions?.length && /^(write|fix|apply measure) /.test(c.label),
  );
  for (const c of asked)
    for (const q of c.reply.openQuestions)
      if (!(out?.decisions || []).some((d) => norm(d.question) === norm(q.title)))
        aBad.push(`"${q.title}" not decided`);
  for (const d of out?.decisions || []) {
    if (d.kind === "failure") continue;
    const targets = d.outcome === "impossible" ? d.designs : [d.design, ...(d.designs || [])];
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
        aBad.push(`${d.id} not applied to ${x}`);
    }
  }
  check("everyQuestionDecidedAndApplied", aBad);

  // impossibleOnlyVerified: an "impossible" answer whose ledger check holds is listed in `impossible` and its targets
  // get "impossible" to apply; one whose check fails is a provisional ordinary decision that keeps the feature
  const iBad = [];
  for (const c of calls.filter(
    (c) => c.label.startsWith("decide ") && c.reply?.outcome === "impossible",
  )) {
    const ok = verifiedBy(ledgerOf(c.label));
    const d = (out?.decisions || []).find((x) => norm(x.question) === norm(qOf(c)[3]));
    if (!d) {
      iBad.push(`${c.label}: no decision`);
      continue;
    }
    if (
      ok &&
      (d.outcome !== "impossible" || !(out.impossible || []).some((e) => e.feature === d.question))
    )
      iBad.push(`${d.id}: verified impossibility not listed`);
    if (
      !ok &&
      (d.outcome === "impossible" || !d.provisional || !d.decision.startsWith("Keep the feature"))
    )
      iBad.push(
        `${d.id}: unverified impossibility accepted (${d.outcome}, provisional ${d.provisional})`,
      );
  }
  check("impossibleOnlyVerified", iBad);

  // impossibleStopsOnlyItsPart: after an impossible decision every written design outside its targets is still reviewed
  // (later reviews exist) and settles; the targets get the removal applied
  const pBad = [];
  for (const e of out?.impossible || []) {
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
          pBad.push(`${x}: removal not applied`);
        continue;
      }
      // a review of the design itself (the whole review covers every written design, so it does not count)
      const later = reviews.filter(
        (r) =>
          r.letters.includes(x) &&
          r.c.i > (lg?.i || 0) &&
          r.c.label.startsWith("review ") &&
          r.c.reply,
      );
      if (!later.length) pBad.push(`${x} not reviewed after the impossible decision`);
      if (!out.designs.find((d) => d.letter === x)?.settled) pBad.push(`${x} did not settle`);
    }
  }
  check("impossibleStopsOnlyItsPart", pBad);

  // failureRetriedThenDecided: a write, review or fix call with no answer is run once more; when that fails too, a
  // decision of kind failure for that design names the label
  const fBad = [];
  for (const c of calls.filter(
    (c) =>
      c.reply === null &&
      !/retry/.test(c.label) &&
      /^(write|review|whole review|fix) /.test(c.label) &&
      !c.label.endsWith(" classify"),
  )) {
    const retryLabel = `${c.label} retry`;
    const r = calls.filter((k) => k.label === retryLabel && k.i > c.i);
    if (r.length !== 1) {
      fBad.push(`${c.label}: ${r.length} retries`);
      continue;
    }
    if (
      r[0].reply === null &&
      !decideCalls.some(
        (k) => k.i > r[0].i && /\(failure\)/.test(k.prompt) && k.prompt.includes(`"${c.label}"`),
      ) &&
      !(out?.decisions || []).some(
        (d) => d.kind === "failure" && d.question.includes(`"${c.label}"`),
      )
    )
      fBad.push(`${c.label}: failed twice and not decided`);
  }
  check("failureRetriedThenDecided", fBad);

  // reportListed: a decision with an important kind, a provisional one or an approval answered no is in reportAfterwards
  // with that reason, and no other decision is
  const imBad = [];
  for (const d of out?.decisions || []) {
    const want = [
      ...(d.provisional ? ["provisional"] : []),
      ...(d.importantKind ? ["important kind"] : []),
      ...(d.approval === "no" ? ["approval no"] : []),
    ];
    const got = (out.reportAfterwards || []).find((x) => x.id === d.id);
    if (want.length && !got) imBad.push(`${d.id} not in reportAfterwards`);
    if (!want.length && got) imBad.push(`${d.id} in reportAfterwards without a reason`);
    if (got && JSON.stringify(got.reportAfterwards) !== JSON.stringify(want))
      imBad.push(
        `${d.id} reasons ${JSON.stringify(got.reportAfterwards)} want ${JSON.stringify(want)}`,
      );
  }
  check("reportListed", imBad);

  // formRetried: a decision whose answer does not take the form of its question (an approval without yes or no, a method with
  // fewer than two options) is asked once more with the label "<label> form"; any other decision is not
  const formBad = [];
  for (const c of decideCalls) {
    const r = c.reply;
    const bad =
      !!r &&
      ["decided", "impossible"].includes(r.outcome) &&
      ((r.questionKind === "approval" && !["yes", "no"].includes(r.approval)) ||
        (r.questionKind === "method" && (r.options || []).length < 2));
    const has = calls.some((k) => k.label === `${c.label} form`);
    if (bad !== has) formBad.push(`${c.label}: bad form ${bad}, retried ${has}`);
  }
  check("formRetried", formBad);

  // fableWhenNoBasis: an Opus decision with no citation and no measurement, or a provisional one, is decided again by
  // Fable; one with a basis is not
  const fbBad = [];
  for (const c of decideCalls) {
    const r = c.reply;
    const want =
      !!r &&
      ((r.citations || []).length + (r.measurements || []).length === 0 || r.provisional === true);
    const has = calls.some((k) => k.label === `${c.label} fable`);
    if (want !== has) fbBad.push(`${c.label}: fable ${has ? "called" : "missing"}`);
  }
  check("fableWhenNoBasis", fbBad);
  // ---------- adviser, decision outcomes, reading check, skip flags (owner, 2026-11-19) ----------
  const asks = calls.filter((c) => /^ask \S+ \d+$/.test(c.label));
  const designerCall = (c) =>
    /^(write|fix|apply measure) /.test(c.label) && !c.label.startsWith("fix units.json");

  // askServed: every ask of a designer reply gets one adviser call (Opus, or Fable for a question this designer asked
  // before), then the same designer continues with a "... asked" call that carries the advice; all are in out.advice.
  // The asks of a reply after the last round that maxAskRounds allows are not served.
  const askBad = [];
  const seenAsk = new Set();
  let used = 0;
  const lastRound = (c) =>
    c.label.endsWith(" asked") &&
    calls.filter((k) => k.i <= c.i && k.label === c.label).length >=
      (args.maxAskRounds ?? Infinity);
  for (const c of calls.filter((c) => designerCall(c) && c.reply?.asks?.length && !lastRound(c))) {
    const x = letterOf(c.label);
    for (const a of c.reply.asks) {
      const ad = asks.find(
        (k, idx) => idx >= used && k.i > c.i && k.prompt.includes(`Question: ${a.question}`),
      );
      if (!ad) {
        askBad.push(`${c.label}: "${a.question}" not served`);
        continue;
      }
      used = asks.indexOf(ad) + 1;
      const key = `${x}|${a.question}`;
      if (ad.model !== (seenAsk.has(key) ? "fable" : "opus"))
        askBad.push(`${ad.label}: ${ad.model} for "${a.question}"`);
      seenAsk.add(key);
      const next = calls.find(
        (k) => k.i > ad.i && letterOf(k.label) === x && k.label.endsWith(" asked"),
      );
      if (!next || !next.prompt.includes(JSON.stringify(a.question)))
        askBad.push(`${ad.label}: the advice does not return to ${x}`);
    }
  }
  if (out && out.advice?.calls !== asks.length)
    askBad.push(`advice.calls ${out.advice?.calls}, ask calls ${asks.length}`);
  for (const [k, ad] of asks.entries())
    if (out?.advice?.entries?.[k]?.model !== ad.model) askBad.push(`advice entry ${k} model`);
  check("askServed", askBad);

  // adviserDecidesNothing: an advice is never a decision; an adviser call edits nothing (no editor label) and is not
  // followed by a decision that quotes it unless the decision agent asked for it
  const advBad = [];
  for (const ad of asks)
    for (const d of out?.decisions || [])
      if (ad.reply && d.decision === ad.reply.advice)
        advBad.push(`${d.id} is the advice of ${ad.label}`);
  check("adviserDecidesNothing", advBad);

  // decideOutcomesServed: "advice" is followed by an adviser call and a new round; "measure" by a measure call and a new
  // round, or under skipMeasure by no measure call and a provisional decision that carries the requests
  const oBad = [];
  for (const c of calls.filter(
    (c) =>
      /^decide \S+ \d+( round\d)?$/.test(c.label) &&
      ["advice", "measure"].includes(c.reply?.outcome),
  )) {
    const [, x, n] = /^decide (\S+) (\d+)/.exec(c.label);
    const nextRound = calls.find(
      (k) => k.i > c.i && new RegExp(`^decide ${x} ${n} round\\d$`).test(k.label),
    );
    if (!nextRound) oBad.push(`${c.label}: no next round`);
    const between = calls.filter((k) => k.i > c.i && (!nextRound || k.i < nextRound.i));
    if (c.reply.outcome === "advice" && !between.some((k) => k.label.startsWith("ask ")))
      oBad.push(`${c.label}: no adviser call`);
    if (c.reply.outcome === "measure") {
      const m = between.some((k) => k.label === `measure ${x} decide${n}`);
      if (args.skipMeasure ? m : !m)
        oBad.push(`${c.label}: measure call ${m ? "made" : "missing"}`);
      const d = (out?.decisions || []).find((e) => norm(e.question) === norm(qOf(c)[3]));
      if (args.skipMeasure && !(d?.provisional && d.measureRequests?.length))
        oBad.push(`${c.label}: not provisional with its requests`);
    }
  }
  check("decideOutcomesServed", oBad);

  // rereadOnce: a reply that fails the reading check gets exactly one "<label> reread" call; when that fails too, the
  // label is in designs[].readFailures and the run goes on
  const rBad3 = [];
  const failing = calls.filter(
    (c) =>
      c.label.startsWith("readcheck ") &&
      c.reply &&
      JSON.parse(c.reply.output || "{}").ok === false,
  );
  for (const rc of failing) {
    const src = calls
      .filter(
        (k) =>
          k.reply &&
          k.end < rc.start &&
          Array.isArray(k.reply.reads) &&
          rc.prompt.includes(JSON.stringify(k.reply.reads)) &&
          k.reply.reads.length,
      )
      .at(-1);
    if (!src) continue;
    const base = src.label.replace(/ reread$/, "");
    const rr = calls.filter((k) => k.label === `${base} reread`);
    if (rr.length !== 1) rBad3.push(`${base}: ${rr.length} reread calls`);
    if (src.label.endsWith(" reread")) {
      const x = letterOf(base);
      if (!out?.designs?.find((d) => d.letter === x)?.readFailures?.some((f) => f.label === base))
        rBad3.push(`${base}: second failure not recorded`);
    }
  }
  if (calls.some((c) => c.label.endsWith(" reread reread"))) rBad3.push("a second reread");
  check("rereadOnce", rBad3);

  // ---------- measurement gate (owner, 2026-11-23) ----------
  const gateCalls = calls.filter((c) => /^measure [A-Z] g\d+$/.test(c.label) && c.reply);
  // measureSettled: a pass that answered something is followed by another pass of the same design (the loop ends on a pass that
  // answers nothing new), unless the measurement is off or the loop has an upper bound
  const msBad = [];
  if (!args.skipMeasure && !args.measureLoopMax)
    for (const c of gateCalls) {
      const [, x, n] = /^measure (\w) g(\d+)$/.exec(c.label);
      if (c.reply.answered > 0 && !calls.some((k) => k.label === `measure ${x} g${Number(n) + 1}`))
        msBad.push(`${c.label}: answered, no further pass`);
    }
  check("measureSettled", msBad);
  // unmeasurableDecided: a request that needs another environment or could not run is a question of the decision agent, decided
  // provisionally and listed in reportAfterwards
  const umBad = [];
  for (const c of gateCalls) {
    const x = /^measure (\w)/.exec(c.label)[1];
    for (const r of c.reply.notMeasured || []) {
      const d = (out?.decisions || []).find(
        (y) => y.kind === "unmeasurable" && y.question.includes(`Request ${r.id} of design ${x} `),
      );
      if (!d) umBad.push(`${c.label}: ${r.id} not decided`);
      else {
        if (!d.provisional) umBad.push(`${d.id} not provisional`);
        if (!(out.reportAfterwards || []).some((y) => y.id === d.id))
          umBad.push(`${d.id} not in reportAfterwards`);
      }
    }
  }
  check("unmeasurableDecided", umBad);
  // handoutOnlyWhenTrue: the handout call runs once when a request came back with handout true, and not otherwise; the report
  // lists exactly the requests with handout true
  const hoBad = [];
  const handedOut = gateCalls.flatMap((c) =>
    (c.reply.notMeasured || [])
      .filter((r) => r.handout)
      .map((r) => `${/^measure (\w)/.exec(c.label)[1]}:${r.id}`),
  );
  const hoCalls = calls.filter((c) => c.label === "handout").length;
  if (hoCalls !== (handedOut.length && !args.skipMeasure ? 1 : 0))
    hoBad.push(`${hoCalls} handout calls for ${handedOut.length} requests`);
  const listed = (out?.handout || []).map((r) => `${r.design}:${r.id}`);
  for (const k of handedOut) if (!listed.includes(k)) hoBad.push(`${k} not in handout`);
  for (const k of listed)
    if (!handedOut.includes(k)) hoBad.push(`${k} in handout without handout true`);
  check("handoutOnlyWhenTrue", hoBad);
  // reviewAfterSpecChange: a measured result that changed the specification or the approach is followed by a review of that
  // design in its next round; a change of the test viewpoints alone is not
  const rvBad = [];
  for (const c of calls.filter((k) => /^apply measure [A-Z] g\d+$/.test(k.label) && k.reply)) {
    const x = /^apply measure (\w)/.exec(c.label)[1];
    const spec = (c.reply.changed || []).some((y) => y === "specification" || y === "approach");
    const roundOfLabel = (k) => Number(/ r(\d+)/.exec(k.label)?.[1] || 5);
    const before = calls.filter(
      (k) =>
        /^review \w+ r\d+/.test(k.label) && k.label.startsWith(`review ${x} `) && k.end <= c.start,
    );
    const after = calls.filter(
      (k) =>
        /^review \w+ r\d+/.test(k.label) && k.label.startsWith(`review ${x} `) && k.start >= c.end,
    );
    if (!before.length || !after.length) continue;
    const a = Math.max(...before.map(roundOfLabel));
    const b = Math.min(...after.map(roundOfLabel));
    if (spec && b !== a + 1)
      rvBad.push(
        `${c.label}: changed the specification, next review is round ${b} after round ${a}`,
      );
  }
  check("reviewAfterSpecChange", rvBad);

  // rolesGiven: a writer of a design and a decision agent are told to read the rules of their role and the project rules
  const roleBad = [];
  for (const c of calls) {
    const w = /^write (\w+) /.exec(c.label);
    const unitsWriter = new RegExp(
      `^(write ${U}|fix units\\.json \\d+)( retry| asked| reread)*$`,
    ).test(c.label);
    const role = unitsWriter
      ? "unitsWriter"
      : w && w[1] !== U
        ? "writer"
        : /^decide \S+ \d+/.test(c.label)
          ? "decider"
          : /^review \w+ r\d+ (sonnet|opus)( retry| reread)?$/.test(c.label)
            ? "reviewer"
            : /^(whole review fable|review \w+ r\d+ fable)( retry| reread)?$/.test(c.label)
              ? "wholeReviewer"
              : /^(fix [A-Z] r\d+( classify| decisions)?( asked)?|apply measure \w+ g\d+)( reread)?$/.test(
                    c.label,
                  )
                ? "fixer"
                : /^(measure [A-Z] (g\d+|decide\d+)|handout)( reread)?$/.test(c.label)
                  ? "measurer"
                  : /^ask [A-Z] \d+( reread)?$/.test(c.label)
                    ? "adviser"
                    : /^reconcile( reread)?$/.test(c.label)
                      ? "reconciler"
                      : null;
    const file = {
      unitsWriter: "units-writer",
      writer: "writer",
      decider: "decider",
      reviewer: "reviewer",
      wholeReviewer: "whole-reviewer",
      fixer: "fixer",
      measurer: "measurer",
      adviser: "adviser",
      reconciler: "reconciler",
    }[role];
    if (!role || !c.prompt) continue;
    const project = at((args.rules.roles[role] || [])[0] || ""); // the fixer has no project rules in the mock
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const told = new RegExp(
      `Read ${esc(at(args.flowDir))}/roles/common\\.md and ${esc(at(args.flowDir))}/roles/${file}\\.md whole${(args.rules.roles[role] || []).length ? `, then the project rules of your role: [^\\n]*${esc(project)}` : (args.rules.common || []).length ? ", then the project rules of your role: " : "\\."}`,
    );
    // the project rules that every agent reads (rules.common) are in the same line
    for (const f of (args.rules.common || []).map(at))
      if (!new RegExp(`your role: [^\\n]*${esc(f)}`).test(c.prompt))
        roleBad.push(`${c.label}: the prompt does not name ${f}`);
    if (!told.test(c.prompt))
      roleBad.push(`${c.label}: the prompt does not name the role rules and ${project}`);
  }
  check("rolesGiven", roleBad);

  // askServedFirst: a designer reply that asks the adviser is followed by the adviser call and not by a reading check or a
  // reread of that reply
  const asBad = [];
  for (const c of calls.filter(
    (k) =>
      k.reply?.asks?.length &&
      /^(write|fix|apply measure) /.test(k.label) &&
      !k.label.endsWith(" asked"),
  )) {
    const x = /^(?:write|fix|apply measure) (\w+)/.exec(c.label)[1];
    const served = calls.some(
      (k) => new RegExp(`^ask ${x} \\d+$`).test(k.label) && k.start > c.end,
    );
    const reread = calls.some((k) => k.label === `${c.label} reread`);
    if (!served) asBad.push(`${c.label}: the ask was not served`);
    if (reread) asBad.push(`${c.label}: reread before the ask was served`);
  }
  check("askServedFirst", asBad);

  // phasesMatchRoles: every agent runs in a phase that meta.phases declares, and the phase fits its role (a fixer in Fix, a
  // reviewer in Review, a whole review in Whole review, the adviser and its log in Advise, a measurer in Measure, the
  // decision agent and its ledger in Decide)
  const phBad = [];
  const want = (label) =>
    label.startsWith("fix units.json")
      ? "Units"
      : label.startsWith("fix ")
        ? "Fix"
        : label.startsWith("ask ")
          ? "Advise"
          : /^(decide |ledger )/.test(label)
            ? "Decide"
            : /^(whole review fable|review \w+ r5 fable)/.test(label)
              ? "Whole review"
              : label.startsWith("review ")
                ? "Review"
                : label.startsWith("apply measure ")
                  ? "Fix"
                  : /^(measure |handout)/.test(label)
                    ? "Measure"
                    : label.startsWith("advicelog ")
                      ? "Advise"
                      : null;
  for (const c of calls) {
    if (declaredPhases.length && c.phase && !declaredPhases.includes(c.phase))
      phBad.push(`${c.label}: phase ${c.phase} is not in meta.phases`);
    const w = want(c.label);
    if (w && c.phase && c.phase !== w) phBad.push(`${c.label}: phase ${c.phase}, want ${w}`);
  }
  check("phasesMatchRoles", phBad);

  // adviceLogged: every adviser call is followed by one call that appends it to ADVICE.md
  const alBad = [];
  for (const c of calls.filter((k) => /^ask \w+ \d+$/.test(k.label))) {
    const [, x, n] = /^ask (\w+) (\d+)$/.exec(c.label);
    const logged = calls.filter((k) => k.label === `advicelog ${x} ${n}` && k.start > c.end);
    if (logged.length !== 1) alBad.push(`${c.label}: ${logged.length} log calls`);
  }
  check("adviceLogged", alBad);

  // reconcileEarly: the reconciler runs once, after the writers and before the first review, when two or more designs were
  // written; each item it returns is decided as a question of kind "shared", and the designs that the decision names are fixed
  const rcBad = [];
  const rcCalls = calls.filter((c) => c.label === "reconcile");
  const wroteDesigns = calls.filter((c) => /^write [A-Z] /.test(c.label) && c.label[6] !== U);
  const firstReview = calls.find((c) => /^review [A-Z] r1 /.test(c.label));
  const nDesigns = args.skipWrite ? args.designs.length : wroteDesigns.length; // with skipWrite the designs exist already
  if (rcCalls.length !== (nDesigns >= 2 ? 1 : 0))
    rcBad.push(`${rcCalls.length} reconcile calls for ${nDesigns} designs`);
  for (const c of rcCalls) {
    if (wroteDesigns.some((w) => w.end > c.start)) rcBad.push("reconcile before a writer finished");
    if (firstReview && firstReview.start < c.end) rcBad.push("reconcile after the first review");
    for (const it of c.reply?.items || []) {
      const d = (out?.decisions || []).find(
        (y) => y.kind === "shared" && y.question.includes(`Shared item "${it.name}"`),
      );
      if (!d) rcBad.push(`${it.name}: not decided`);
      else
        for (const x of d.designs)
          if (!calls.some((k) => new RegExp(`^fix ${x} r\\d+ decisions$`).test(k.label)))
            rcBad.push(`${it.name}: design ${x} not fixed`);
    }
  }
  check("reconcileEarly", rcBad);

  // goalGiven: every writer, fixer, reviewer and decision agent of a design is told the goal file of the round and the
  // chapter of that design
  const gBad = [];
  const escG = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const c of calls) {
    const m = /^(write|fix|review|decide) (\w+)\b/.exec(c.label);
    if (!m || !c.prompt) continue;
    const ch = args.designs.find((d) => d.letter === m[2])?.chapter;
    if (!new RegExp(`goal[^\\n]*${escG(at(args.goal))}`).test(c.prompt))
      gBad.push(`${c.label}: the prompt does not say that ${at(args.goal)} is the goal`);
    if (
      ch &&
      !c.prompt.includes(`The chapter of this design is "${ch}"`) &&
      !c.label.startsWith("review whole")
    )
      gBad.push(`${c.label}: the prompt does not name the chapter "${ch}"`);
  }
  check("goalGiven", gBad);

  // toolsFromToolsDir: every reading check runs the shared checker of toolsDir
  check(
    "toolsFromToolsDir",
    calls
      .filter(
        (c) =>
          c.label.startsWith("readcheck ") &&
          !c.prompt.includes(`node ${at(args.toolsDir)}/check-reads.mjs ${args.root} <<`),
      )
      .map((c) => c.label),
  );

  // everyReplyReadChecked: each writer, fixer, reviewer and decision agent reply is followed by a reading check
  // (a decision reply is a "decide <letter> <n>" call with an optional "round<k>", "fable" or "form" ending)
  // a reading check and its retry are one check
  const rcCount =
    calls.filter((c) => c.label.startsWith("readcheck ") && !c.label.endsWith(" retry")).length +
    calls.filter((c) => c.reply?.readCheck).length;
  // a reply that asks the adviser, or a decision that asks for advice, is not read-checked (the reply
  // that continues with the advice is)
  const asksAdviser = (c) =>
    (c.reply?.asks?.length && /^(write|fix|apply measure) /.test(c.label)) ||
    c.reply?.outcome === "advice";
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
  check(
    "everyReplyReadChecked",
    rcCount === replies ? [] : [`${rcCount} checks for ${replies} replies`],
  );

  // everyNullRetried: a call that gives no answer is run once more as "<label> retry", and a retry is not run again
  const nrBad = [];
  const failed = calls.filter((k) => k.reply === null && !k.label.endsWith(" retry"));
  for (const l of new Set(failed.map((k) => k.label))) {
    const nulls = failed.filter((k) => k.label === l).length;
    const retries = calls.filter((k) => k.label === `${l} retry`).length;
    if (retries !== nulls) nrBad.push(`${l}: ${retries} retries for ${nulls} failures`);
  }
  for (const c of calls.filter((k) => k.label.endsWith(" retry retry"))) nrBad.push(c.label);
  check("everyNullRetried", nrBad);

  // uncheckedReadsReported: a reading check whose retry gives no answer either goes to readUnchecked of its design, and
  // the reply it was to check is used without a reread
  const ucBad = [];
  const deadChecks = {};
  // the label of a reading check is "readcheck <label of the checked call>"
  for (const c of calls.filter(
    (k) => k.label.startsWith("readcheck ") && !k.label.endsWith(" retry") && k.reply === null,
  ))
    if (calls.find((k) => k.label === `${c.label} retry`)?.reply === null) {
      const x = letterOf(c.label.slice("readcheck ".length));
      deadChecks[x] = (deadChecks[x] || 0) + 1;
    }
  for (const d of out?.designs || []) {
    const n = (d.readUnchecked || []).length;
    if (n !== (deadChecks[d.letter] || 0))
      ucBad.push(`${d.letter}: ${n} unchecked for ${deadChecks[d.letter] || 0} dead checks`);
    for (const l of d.readUnchecked || [])
      if (calls.some((k) => k.label === `${l} reread`)) ucBad.push(`${l} reread`);
  }
  check("uncheckedReadsReported", ucBad);

  // noVersionRulesFile: the rules file of a version is dissolved (owner, 2026-11-26); no prompt names it and no reading check
  // expects it: the reading list of a prompt comes from the project rules and the goal file
  const vrBad = [];
  const rulesFile = `${at(args.outDir)}/RULES.md`;
  for (const c of calls) {
    // a reread prompt quotes the reasons of the failed check, which name what the reply listed
    const own = String(c.prompt || "").split("\nYour last reply failed the reading check")[0];
    if (/rules file of the (round|version)/.test(own))
      vrBad.push(`${c.label}: names a rules file of the round`);
    const expected = c.label.startsWith("readcheck ") ? readsExpected(c.prompt) : [];
    if (
      expected.some((e) => e.file === rulesFile) ||
      (!/^(readcheck|ledger) /.test(c.label) && own.includes(rulesFile))
    )
      vrBad.push(`${c.label}: names ${rulesFile}`);
  }
  check("noVersionRulesFile", vrBad);

  // unitsPromptTaskOnly: the units writer's prompts give the shape of units.json with the field "branch" and carry no rule of
  // its role (the PR cut and its limit are in roles/units-writer.md and its project rules); its reading list holds its role rules
  const upBad = [];
  for (const c of calls.filter((k) =>
    new RegExp(`^(write ${U}|fix units\\.json \\d+)$`).test(k.label),
  )) {
    if (!c.prompt.includes('"branch": "<name>'))
      upBad.push(`${c.label}: the shape has no unit field "branch"`);
    for (const rule of ["PR cut (owner rule)", "100 distinct paths", "Follow RULES.md"])
      if (c.prompt.includes(rule)) upBad.push(`${c.label}: carries "${rule}"`);
    const rc = c.reply && calls.find((k) => k.label === `readcheck ${c.label}` && k.start > c.end);
    if (!c.reply) continue; // a failed call is not read-checked
    const exp = (
      rc ? readsExpected(rc.prompt) : c.reply.readCheck ? readsExpected(c.prompt) : []
    ).map((e) => e.file);
    for (const f of [
      `${at(args.flowDir)}/roles/units-writer.md`,
      ...(args.rules.roles.unitsWriter || []).map(at),
      at(args.goal),
    ])
      if (!exp.includes(f)) upBad.push(`${c.label}: the reading check does not expect ${f}`);
  }
  if (!calls.some((k) => k.label === `write ${U}`)) upBad.push(`no write ${U}`);
  check("unitsPromptTaskOnly", upBad);

  // skipFlags: skipWrite calls no writer of A to C and still reviews each design from round 1; skipMeasure makes no
  // measure call, no apply of a measurement and no handout
  const kBad = [];
  if (args.skipWrite) {
    for (const c of calls)
      if (c.label.startsWith("write ") && letterOf(c.label) !== U)
        kBad.push(`${c.label} under skipWrite`);
    for (const d of args.designs || [])
      if (!calls.some((c) => c.label === `review ${d.letter} r1 sonnet`))
        kBad.push(`${d.letter} has no round 1`);
  }
  if (args.skipMeasure)
    for (const c of calls)
      if (/^(measure |apply measure |handout)/.test(c.label))
        kBad.push(`${c.label} under skipMeasure`);
  check("skipFlags", kBad);

  // warningsByFile: more than 10 shared-file warnings are grouped by file with their counts; warnings stay as they were
  const wBad = [];
  const uc = calls.filter((c) => c.label.startsWith("check units.json ")).at(-1)?.reply;
  const shared = (uc?.warnings || []).filter((w) =>
    /^\S+ and \S+ both touch the shared file .+$/.test(w),
  );
  if (out?.unitsJson && uc) {
    if (JSON.stringify(out.unitsJson.warnings) !== JSON.stringify(uc.warnings))
      wBad.push("warnings changed");
    if (shared.length > 10) {
      const g = out.unitsJson.warningsByFile || [];
      if (g.reduce((a, e) => a + e.count, 0) !== shared.length) wBad.push("counts do not add up");
      for (const e of g)
        if (shared.filter((w) => w.endsWith(` ${e.file}`)).length !== e.count)
          wBad.push(`${e.file} count ${e.count}`);
    } else if (out.unitsJson.warningsByFile) wBad.push("grouped with 10 or fewer warnings");
  }
  check("warningsByFile", wBad);
  return results;
}
