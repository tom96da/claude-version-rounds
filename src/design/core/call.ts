// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ASK_TEXT, advise } from "./advice.ts";
import { readCheck, readFailures, readsText } from "./reads.ts";
import { run } from "./run.ts";

/**
 * A writer, reviewer or fixer that gives no answer is run once more (opts.retry false: not). A
 * review keeps its label after "retry " so that its round is counted once; any other label gets "
 * retry" at the end. with opts.reads (the files the prompt names), the reply's "reads" is checked
 * by check-reads.mjs; a failed check gets one "<label> reread" call of the same designer, and a
 * second failure is recorded in readFailures and the reply is used as it is. with opts.asks, the
 * designer may return "asks"; each is served by the adviser and the designer continues with the
 * advice ("write X asked" / "fix X rN asked"), one at a time, with no limit.
 */
export const call = async (model, prompt, opts) => {
  const full = prompt + (opts.reads ? readsText(opts.reads) : "") + (opts.asks ? ASK_TEXT : "");
  let out = await run(model, full, opts);
  if (!out && opts.retry !== false) {
    const label = /^(review|whole review) /.test(opts.label)
      ? `retry ${opts.label}`
      : `${opts.label} retry`;
    out = await run(model, full, { ...opts, label });
  }
  if (!out) return null;
  // A reply that asks the adviser has stopped early: it is not read-checked. The reply that continues with the advice is.
  const asking = opts.asks && opts.serve !== false && (out.asks || []).length > 0;
  if (opts.reads && !asking) {
    const first = await readCheck(opts.letter, opts.reads, out.reads, opts.phase);
    if (!first.ok) {
      const again = await run(
        model,
        `${full}\nYour last reply failed the reading check: ${first.reasons.join("; ")}. Read those files whole now (the part named, for a file read in part), then do the task again and reply with the full schema.`,
        { ...opts, label: `${opts.label} reread` },
      );
      const second = again
        ? await readCheck(opts.letter, opts.reads, again.reads, opts.phase)
        : first;
      if (again) out = again;
      if (!second.ok)
        for (const x of opts.owners || [opts.letter])
          (readFailures[x] ||= []).push({ label: opts.label, reasons: second.reasons });
    }
  }
  while (opts.asks && opts.serve !== false && (out.asks || []).length) {
    const answers = [];
    for (const a of out.asks) {
      const ad = await advise(
        opts.letter,
        `designer ${opts.letter}`,
        a.kind,
        a.question,
        a.context,
      );
      answers.push({
        question: a.question,
        advice: ad ? ad.advice : "the adviser gave no answer",
        basis: ad ? ad.basis : "",
      });
    }
    const m = /^(write \S+|fix \S+ r\d+)/.exec(opts.label);
    const next = await call(
      model,
      `${prompt}\nThe adviser answered your asks (it decides nothing; you decide what the design says): ${JSON.stringify(answers)}\nContinue your task with this advice and reply with the full schema.`,
      { ...opts, label: `${m ? m[1] : opts.label} asked`, serve: false },
    );
    if (!next) break;
    out = {
      ...next,
      resolutions: [...(out.resolutions || []), ...(next.resolutions || [])],
      openQuestions: [...(out.openQuestions || []), ...(next.openQuestions || [])],
      rejected: [...(out.rejected || []), ...(next.rejected || [])],
    };
  }
  return out;
};
