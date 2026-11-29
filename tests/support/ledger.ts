// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { Citation, Reply, ToolOutput } from "./runtime.ts";

/** The input of verify-basis.mjs --append. */
export interface LedgerInput {
  citations: Citation[];
  measurements: Citation[];
  entry: {
    from: string;
    question: string;
    decision?: string;
    basis?: string;
    provisional: boolean;
    importantKind: string;
    approval: string;
    designChange: string;
    options: Array<{ option: string; why: string }>;
    proposedStandard: string;
    impossible: boolean;
    supersedes?: string;
  };
}

const ENDED = ["decided", "impossible"];

/** An approval answers yes or no, and a method names two options. */
const formHolds = (r: Reply, prompt: string) =>
  ((r.questionKind !== "approval" && !prompt.includes("This question is an approval")) ||
    ["yes", "no"].includes(r.approval ?? "")) &&
  (r.questionKind !== "method" || (r.options ?? []).length >= 2);

/**
 * The output of verify-basis.mjs for a basis. A quote marked WEAK does not hold.
 *
 * @param b - the cited passages and measurements
 * @param entry - the id the record gives the entry
 * @returns the output of the checker
 */
export function verifyOutput(
  b: Pick<LedgerInput, "citations" | "measurements">,
  entry: string,
): ToolOutput & { entry: string } {
  const items = [...b.citations, ...b.measurements].map((x) => {
    const weak = JSON.stringify(x).includes("WEAK");
    return { item: x.file, ok: !weak, reason: weak ? "the quote is not on that line" : "" };
  });
  return { ok: items.length > 0 && items.every((x) => x.ok), errors: [], items, entry };
}

/**
 * The decision agent appends its own decision when its prompt tells it to, its outcome ends the
 * question, it cites a passage or a measurement, it is not provisional (unless the scenario says it
 * appends a provisional one all the same) and its form holds.
 *
 * @param prompt - the prompt of the call
 * @param reply - the answer of the scenario
 * @param nextId - gives the id of the next entry
 * @returns the reply with "ledger" when it appends, and the input of the append (null when it does
 * not append a new entry)
 */
export function deciderAppends(
  prompt: string,
  reply: Reply | null,
  nextId: () => string,
): { reply: Reply | null; input: LedgerInput | null } {
  const m =
    /--append \S+ <<'BASIS_JSON'\n.*"entry": \{"from": ("(?:[^"\\]|\\.)*"), "question": ("(?:[^"\\]|\\.)*")/s.exec(
      prompt,
    );
  if (
    !m?.[1] ||
    !m[2] ||
    !reply ||
    !ENDED.includes(reply.outcome ?? "") ||
    (reply.citations ?? []).length + (reply.measurements ?? []).length === 0 ||
    (reply.provisional && !reply.appendsProvisional) ||
    !formHolds(reply, prompt)
  )
    return { reply, input: null };
  const input: LedgerInput = {
    citations: reply.citations ?? [],
    measurements: reply.measurements ?? [],
    entry: {
      from: JSON.parse(m[1]) as string,
      question: JSON.parse(m[2]) as string,
      decision: reply.decision,
      basis: reply.basis,
      provisional: !!reply.provisional,
      importantKind: reply.importantKind ?? "",
      approval: reply.approval ?? "",
      designChange: reply.designChange ?? "",
      options: reply.options ?? [],
      proposedStandard: reply.proposedStandard ?? "",
      impossible: reply.outcome === "impossible",
    },
  };
  // a reread of a reply that appended keeps that entry unless the scenario marks a changed decision
  const kept =
    /Your reply appended (D\d+) to the decision record: when your decision stays the same/.exec(
      prompt,
    )?.[1];
  const { changedDecision, appendsProvisional: _a, ...rest } = reply;
  if (kept && !changedDecision)
    return { reply: { ...rest, ledger: verifyOutput(input, kept) }, input: null };
  if (kept) input.entry.supersedes = kept;
  return { reply: { ...rest, ledger: verifyOutput(input, nextId()) }, input };
}
