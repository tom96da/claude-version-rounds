// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

export const qKey = (text) =>
  String(text || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
export const hasBasis = (d) => (d.citations || []).length + (d.measurements || []).length > 0;
/**
 * The form of an answer follows the kind of the question (roles/decider.md): an approval is yes or
 * no, a method names the options considered.
 */
export const formProblem = (d) => {
  if (!d || !["decided", "impossible"].includes(d.outcome)) return "";
  if (d.questionKind === "approval" && !["yes", "no"].includes(d.approval))
    return 'an approval question is answered with approval "yes" or "no"';
  if (d.questionKind === "method" && (d.options || []).length < 2)
    return "a method question names the options considered (at least two) with the reason for each";
  return "";
};
