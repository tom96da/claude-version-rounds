<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# Results

The JSON object that a round returns when it ends. Report it to the user in the order of the keys
below. The keys marked "act" need the user's word. The decision record of the round
(`<outDir>/DECISIONS.md`) holds the full text of every decision.

A decision of either round has a `decision`, its `basis` with `citations` and `measurements`, its
`ledger` entry and `reportAfterwards`, the reasons the user reads it. The reasons are
`provisional` (with `unverified` when the basis did not hold), an important kind of the project
rules, an approval answered no, and, in the implementation round, a design change.

## The design round

A run that the weekly usage ended returns `stopped` (when the week resets) and the designs written
so far; see "Stopped by the weekly usage" below.

- `impossible` (act): the features found technically impossible on a verified basis, with the
  design, the feature, the decision, the basis and the designs it was removed from.
- `reportAfterwards` (act): the decisions the user reads afterwards, each with its reasons.
- `designs`: one entry per design with `rounds`, `reviews`, `settled`, the review `history`, the
  findings its fixers `rejected` and the `disputedRejections`, the `unclassified` findings, the
  agents that gave no answer (`failures`), `readFailures` (replies whose reading check failed) and
  `readUnconfirmed` (replies without the token of a passing check, with the reason
  `no reading check`, `no token` or `wrong token`). Say which designs settled.
- `decisions`: every decision of the round, in the order taken.
- `handout` (act): the measurement requests that cannot be measured here, for the user to run
  elsewhere, with the design and the reason.
- `reconcile`: whether the comparison of the designs for shared items ran or failed, and the items
  it found.
- `unmeasuredClaims`: the claims that the reviewers could not measure, by design or `whole`.
- `unitsJson`: the check of `units.json`, `ok`, every error and the warnings. More than 10
  shared-file warnings are also grouped in `warningsByFile`.
- `wholeReview`, `wholeReviews`: the Fable whole reviews, with the designs, the report and the
  counts of findings.
- `advice`: the calls of the adviser, with who asked, the kind, the question and the answer.
- `unrouted`: findings with no design, empty at the end.
- `feedbackFailures`: the copies of `FEEDBACK.md` that were not made. Their agents read an older
  copy or none.

## The implementation round

A run that does not start returns `started: false` with `reason` and `errors`, the errors of the
check of `units.json`. An error about `args` means the call itself was wrong.

A run that ends returns these keys.

- `refusedOperations` (act): the refused operations that the guard found, such as a push or a
  commit on `main`.
- `recovery` (act): every call of the recovery agent, with the event and its actions.
- `impossible` (act): the features found technically impossible, with the basis and the units that
  depend on them.
- `planChanges`: every change of the live plan, such as a defer, a move, a split, a need, a rewind and
  the dependents of a skip.
- `planWarnings`: the warnings of those changes and of the lane queue, a lane started over the
  limit included.
- `refusedRewinds`: the rewinds refused because their range was rewound twice already. Each
  stopped its lane.
- `final`: the last checks over the whole version, with the branch, the red steps and `green`.
- `prs`: each PR with its branch, whether it was integrated, its commits and `opusHeavyFindings`,
  which the user reads to adjust the threshold of the second Opus review.
- `commits`: the sha and full message of every commit on the PR branches, so the user can rewrite
  a bad message.
- `judgments`: every decision of the run with its basis and its decision record entry.
- `reportAfterwards` (act): the decisions the user reads afterwards, each with its reasons.
- `proposedStandards` (act): the lines of a standard that a decision proposes, for the user to
  give a place.
- `escalatedDecisions`, `claimDecisions`: the findings the reviewers escalated, and the decisions
  on a reviewer's claim about reference behaviour that no measurement answered.
- `consultations`: each failure that went to the decision agent, with the choice (continue,
  partial, skip, defer, move, split, need, rewind, stop).
- `needsMac`: the measurements and decisions that need a run on a Mac.
- `needsSpecs`: the standards submodules an implementer needed that could not be added.
- `designDeviations`: the departures from a design that an implementer declared.
- `suggestions`: the suggestions of the reviewers.
- `failures`: the failures the run went on from.
- `leftOutTests`: the new tests that stayed red, saved as `<outDir>/failing-tests/<unit>.patch`.
- `leftOutParts`: the parts saved under `<outDir>/left-out/` by a partial choice.
- `suppressions`: the diagnostics an implementer or a fixer silenced as a last resort.
- `advice`: the calls of the adviser, also written to `<outDir>/ADVICE.md`.
- `stopped` (act): present when the weekly usage ended the run; see below.
- `stoppedLanes` (act): the lanes the run stopped, with the unit and the reason.
- `disk`: the free space after each clean.
- `bench`: the bench numbers of each measured unit. Give the numbers. They are not a verdict.
- `skippedUnits` (act): the units an audit confirmed need no change, with its evidence.
- `skippedByDecision`: the consultations that chose skip. The edits are under `<outDir>/rescued/`.
- `cascade`: how each dependent of a skipped unit went on, continued with a skip notice, deferred
  or skipped too.
- `unresolved`: what was left unresolved, by stage.
- `rejectedWithEvidence`: the findings a fixer rejected, with the evidence.
- `failedUnits`, `blockedUnits`: the units that ended without a commit, and the units held back by
  one of them or by a stopped lane.
- `deviations`: the changed paths outside the files of a unit, with their reasons.
- `undeclaredDeviations`: the changed paths that the implementer did not report, and a commit the
  implementer made itself.
- `unstableSteps`: the check steps that failed and then passed on their rerun.
- `stepWarnings`: the check steps that passed with warnings.
- `kept`: the worktrees the cleanup kept, with the reason.
- `feedbackFailures`, `readFailures`, `readUnconfirmed`: the keys of the design round, for the
  whole run.

Also list the entries of `FEEDBACK.md` that the run applied.

## Stopped by the weekly usage

`stopped` says the week was at `usageWeekThreshold` and when it resets. The run started no agent
after that, the running ones ended, and the worktrees stay as they are. Tell the user the time of
the reset first. A resume waits for the user's word and for the reset: the design round with
`resumeFromRunId`, the implementation round from `done` (see its skill), where a unit that was
committed resumes at the step it reached.

