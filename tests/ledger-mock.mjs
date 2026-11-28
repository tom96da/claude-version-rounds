// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// The decision agent of the mocks appends its own decision as its prompt tells it: when the outcome ends the question,
// the answer cites a passage or a measurement, it is not provisional and its form holds. A quote with WEAK does not
// hold. The input is the one verify-basis.mjs would get, with "from" and "question" taken from the prompt.

const ENDED = ["decided", "impossible"];

/** Whether the form of an answer holds (an approval is yes or no, a method names two options). */
const formHolds = (r, prompt) =>
  ((r.questionKind !== "approval" && !prompt.includes("This question is an approval")) ||
    ["yes", "no"].includes(r.approval)) &&
  (r.questionKind !== "method" || (r.options || []).length >= 2);

/** The items verify-basis.mjs prints for a basis. */
export const itemsOf = (b) =>
  [...(b.citations || []), ...(b.measurements || [])].map((x) => ({
    item: x.file,
    ok: !JSON.stringify(x).includes("WEAK"),
    reason: JSON.stringify(x).includes("WEAK") ? "the quote is not on that line" : "",
  }));

/** The output of verify-basis.mjs for a basis, with the id of the entry. */
export const verifyOutput = (b, entry) => {
  const items = itemsOf(b);
  return { ok: items.length > 0 && items.every((x) => x.ok), errors: [], items, entry };
};

/**
 * The reply of a decision agent, with "ledger" when it appends.
 *
 * @param prompt - the prompt of the call
 * @param reply - the reply of the scenario
 * @param nextId - gives the id of the next entry
 * @returns the reply, and the input of the append (null when it does not append)
 */
export function deciderAppends(prompt, reply, nextId) {
  const m =
    /--append \S+ <<'BASIS_JSON'\n.*"entry": \{"from": ("(?:[^"\\]|\\.)*"), "question": ("(?:[^"\\]|\\.)*")/s.exec(
      prompt,
    );
  const cites = (reply?.citations || []).length + (reply?.measurements || []).length;
  if (
    !m ||
    !reply ||
    !ENDED.includes(reply.outcome) ||
    !cites ||
    reply.provisional ||
    !formHolds(reply, prompt)
  )
    return { reply, input: null };
  const input = {
    citations: reply.citations || [],
    measurements: reply.measurements || [],
    entry: {
      from: JSON.parse(m[1]),
      question: JSON.parse(m[2]),
      decision: reply.decision,
      basis: reply.basis,
      provisional: !!reply.provisional,
      importantKind: reply.importantKind || "",
      approval: reply.approval || "",
      designChange: reply.designChange || "",
      options: reply.options || [],
      proposedStandard: reply.proposedStandard || "",
      impossible: reply.outcome === "impossible",
    },
  };
  // a reread of a reply that appended keeps that entry
  const kept =
    /Your reply appended (D\d+) to the decision record: when your decision stays the same/.exec(
      prompt,
    );
  // a scenario marks a reply whose decision changed with "changedDecision"
  const { changedDecision, ...rest } = reply;
  if (kept && !changedDecision)
    return { reply: { ...rest, ledger: verifyOutput(input, kept[1]) }, input: null };
  if (kept) input.entry.supersedes = kept[1];
  return { reply: { ...rest, ledger: verifyOutput(input, nextId()) }, input };
}
