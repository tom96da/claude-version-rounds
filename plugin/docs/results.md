<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# Results

The JSON object that a round returns when it ends. Report it to the user in the order of the keys
below. The keys marked "act" need the user's word. `<outDir>/DECISIONS.md` holds the full text of
every decision.

A decision of either round has its `decision`, its `basis` (`citations` and `measurements`), its
`ledger` entry and `reportAfterwards`, the reasons the user reads it: `provisional` (with
`unverified` when the basis did not hold), an important kind of the project rules, an approval
answered no, and, in the implementation round, a design change.

## The design round

A run that the weekly usage ended returns `stopped` and the designs written so far (see "Stopped by
the weekly usage").

| Key | Act | Content |
| --- | :-: | --- |
| `impossible` | ✓ | features found technically impossible on a verified basis, with the design, the decision and the basis |
| `reportAfterwards` | ✓ | decisions the user reads afterwards, with their reasons |
| `handout` | ✓ | measurement requests that cannot be measured here, to run elsewhere, with the design and the reason |
| `designs` | | one entry for each design: `rounds`, `reviews`, `settled`, the review `history`, findings its fixers `rejected` and the `disputedRejections`, `unclassified` findings, `failures` (agents that gave no answer), `readFailures` (a reading check failed) and `readUnconfirmed` (no passing check: `no reading check`, `no token` or `wrong token`); say which designs settled |
| `decisions` | | every decision, in the order taken |
| `reconcile` | | whether the comparison of the designs for shared items ran, and the items it found |
| `unmeasuredClaims` | | claims that the reviewers could not measure, by design or `whole` |
| `unitsJson` | | the check of `units.json`: `ok`, the errors and the warnings (more than 10 shared-file warnings are grouped in `warningsByFile`) |
| `wholeReview`, `wholeReviews` | | the Fable whole reviews: designs, report, counts of findings |
| `advice` | | calls of the adviser: who asked, the kind, the question, the answer |
| `unrouted` | | findings with no design; empty at the end |
| `feedbackFailures` | | copies of `FEEDBACK.md` that were not made, so their agents read an older copy or none |

## The implementation round

A run that does not start returns `started: false` with `reason` and `errors`, the errors of the
check of `units.json`. An error about `args` means the call itself was wrong.

| Key | Act | Content |
| --- | :-: | --- |
| `refusedOperations` | ✓ | refused operations the guard found, such as a push or a commit on `main` |
| `recovery` | ✓ | every call of the recovery agent, with the event and its actions |
| `impossible` | ✓ | features found technically impossible, with the basis and the units that depend on them |
| `reportAfterwards` | ✓ | decisions the user reads afterwards, with their reasons |
| `proposedStandards` | ✓ | lines of a standard that a decision proposes, for the user to place |
| `stopped` | ✓ | present when the weekly usage ended the run (see below) |
| `stoppedLanes` | ✓ | lanes the run stopped, with the unit and the reason |
| `skippedUnits` | ✓ | units an audit confirmed need no change, with its evidence |
| `marks` | ✓ | whether the `Round-Unit` trailers were removed from the PR branches; when not (the round is not complete), the command that removes them |
| `planChanges`, `planWarnings` | | changes of the live plan (defer, move, split, need, rewind, the dependents of a skip; a repair of a lane is in `recovery`), and the warnings of those changes and of the lane queue |
| `refusedRewinds` | | rewinds refused because their range was rewound twice already; each stopped its lane |
| `final` | | the last checks over the whole version: branch, red steps, `green` |
| `prs` | | each PR: branch, whether integrated, commits, and `opusHeavyFindings` (for adjusting the threshold of the second Opus review) |
| `commits` | | the sha and message of every commit on the PR branches, to rewrite a bad message |
| `judgments` | | every decision with its basis and record entry |
| `escalatedDecisions`, `claimDecisions` | | findings the reviewers escalated; decisions on a reviewer's claim about reference behaviour that no measurement answered |
| `consultations` | | failures that went to the decision agent, with the choice (`continue`, `partial`, `skip`, `defer`, `move`, `split`, `need`, `rewind`, `stop`) |
| `skippedByDecision` | | consultations that chose skip; the edits are under `<outDir>/rescued/` |
| `cascade` | | how each dependent of a skipped unit went on: continued with a notice, deferred, or skipped |
| `failedUnits`, `blockedUnits` | | units that ended without a commit, and units held back by one of them or by a stopped lane |
| `unresolved` | | what was left unresolved, by stage |
| `failures` | | failures the run went on from |
| `rejectedWithEvidence` | | findings a fixer rejected, with the evidence |
| `designDeviations` | | departures from a design that an implementer declared |
| `deviations`, `undeclaredDeviations` | | changed paths outside a unit's files, with reasons; changed paths the implementer did not report, and a commit it made itself |
| `suppressions` | | diagnostics silenced as a last resort |
| `suggestions` | | suggestions of the reviewers |
| `leftOutTests`, `leftOutParts` | | new tests that stayed red (`<outDir>/failing-tests/<unit>.patch`); parts saved by a partial choice (`<outDir>/left-out/`) |
| `needsMac`, `needsSpecs` | | measurements and decisions that need a run on a Mac; standards submodules that could not be added |
| `unstableSteps`, `stepWarnings` | | check steps that failed and then passed; steps that passed with warnings |
| `bench` | | the bench numbers of each measured unit; give the numbers, they are no verdict |
| `disk` | | the free space after each clean |
| `kept` | | worktrees the cleanup kept, with the reason |
| `advice` | | calls of the adviser, also in `<outDir>/ADVICE.md` |
| `feedbackFailures`, `readFailures`, `readUnconfirmed` | | as in the design round, for the whole run |

Also list the entries of `FEEDBACK.md` that the run applied.

## Stopped by the weekly usage

`stopped` says the week was at `usageWeekThreshold` and when it resets. The run started no agent
after that, the running ones ended, and the worktrees stay as they are. Tell the user the time of
the reset first. A resume waits for the user's word and for the reset: the design round with
`resumeFromRunId`, the implementation round from `done` (see its skill), where a committed unit
resumes at the step it reached.
