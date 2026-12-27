<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# What each role reads

The files that the prompt of a role lists to read before it starts. A reply names every file it
read, each with a quote from the second half of the file, and `tools/check-reads.mjs` checks that
list; so a file that is in the table is a file the role must read. The prompt may also name other
files for the task (the design of a unit, the record to search); those are not checked.

In the tables:

- **Plugin** is under `skills/<round>/roles/`; **rules** are the lists of the rules file: `common`
  (in the implementation round `common`, then `implCommon`), then the list of the role (`roles`, in
  the implementation round `implRoles`).
- **Plan** is `PLAN.md` (the design round), **goal** the goal file (the implementation round; `PLAN.md` when there is none).
  **Feedback** is the copy of `FEEDBACK.md` made for the design, unit or
  stage (`<outDir>/feedback/<key>.md`).

## Design round

Every role reads its plugin files, its rules, the plan and its feedback copy, and:

| Role | Plugin | Also reads |
| --- | --- | --- |
| `writer` | `common`, `writer` | |
| `decider` | `common`, `decider` | |
| `reviewer` | `common`, `reviewer` | the design |
| `wholeReviewer` | `common`, `whole-reviewer` | every design |
| `fixer` | `common`, `fixer` | the design, the reports and measure results it fixes by |
| `measurer` | `common`, `measurer` | |
| `adviser` | `common`, `adviser` | |
| `reconciler` | `common`, `reconciler` | every design |
| `unitsWriter` | `common`, `units-writer` | the designs |

## Implementation round

Every role reads its plugin files, its rules, the goal file and its feedback copy, and:

| Role | Plugin | Also reads |
| --- | --- | --- |
| `implementer` | `common`, `implementer` | the skip notice, when a unit it depends on was skipped |
| `fixer` | `common`, `implementer`, `fixer` | |
| `reviewer` | `common`, `reviewer` | |
| `wholeReviewer` | `common`, `reviewer`, `whole-reviewer` | |
| `decider` | `common`, `decider` | |
| `adviser` | `common`, `adviser` | |
| `diagnoser` | `common`, `diagnoser` | |
| `measurer` | `common`, `measurer` | |
| `integrator` | `common`, `integrator` | |
| `recovery` | `common`, `recovery` | |
| `committer` | `common`, `committer` | |

The `runner`, which runs the command that a prompt gives, reads `roles/common.md` and nothing else.

No role reads the whole record, `<outDir>/DECISIONS.md`. The roles that need it search it with
`tools/search-record.mjs` before they ask, decide, measure or act: the decision agent and the writer
in the design round; the decision agent, the implementer, the reviewer, the fixer, the measurer, the
integrator and the recovery role in the implementation round.

A fixer answers `decided`, with the id of the decision, when the record already covers a finding and leaves the code as it is.
The script looks the id up, lists the finding as unresolved and asks no decision agent; an id that the record does not hold, or
that a later decision replaces, goes to the decision agent as an escalation.
