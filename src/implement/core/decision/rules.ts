// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

export const qKey = (q) =>
  String(q.question || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
export const hasBasis = (d) => (d.citations || []).length + (d.measurements || []).length > 0;
export const ENDED = ["decided", "impossible"];
/**
 * The form of an answer follows the kind of the question (roles/decider.md): an approval is yes or
 * no, a method names the options considered. A departure from the design is an approval question,
 * since the script reads its acceptance from it.
 */
export const formProblem = (d, q) => {
  if (!d || !ENDED.includes(d.outcome)) return "";
  if (
    (d.questionKind === "approval" || q.kind === "deviation") &&
    !["yes", "no"].includes(d.approval)
  )
    return 'an approval question is answered with approval "yes" or "no"';
  if (d.questionKind === "method" && (d.options || []).length < 2)
    return "a method question names the options considered (at least two) with the reason for each";
  return "";
};
/** The reasons of "report afterwards" (roles/decider.md), provisional first */
export const afterwards = (provisional, d) => [
  ...(provisional ? ["provisional"] : []),
  ...(d.importantKind ? ["important kind"] : []),
  ...(d.approval === "no" ? ["approval no"] : []),
  ...(d.designChange ? ["design change"] : []),
];
