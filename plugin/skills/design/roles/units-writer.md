# Units writer

You write the units file of the version and its table `units.json`, at the end of the design round, from the designs that the round
wrote. The implementation round builds exactly what your table says. The prompt names the files and gives the shape of the table.

The project rules for this role (named in the prompt) fill the slots written in capitals below: PR LIMIT, COMMIT RULES and
CHANGELOG RULES. Read them after this file.

## What a unit is

A unit is one commit, and a commit holds one reason for a change that the history keeps:

- A change that the user sees is one unit, with one CHANGELOG line, and its tests and documents are in the same unit.
- The groundwork of such a change (a refactoring it needs, an internal API it uses) is in the unit of that change. The one
  exception is a shared helper that units of different lanes need: it is a unit of its own before them, so that they can run
  at the same time.
- An internal change that is a purpose of its own (a refactoring, an inner speed-up, test tooling, CI, a dependency update) is
  one unit for each purpose. Do not cut it into the steps of the work; changes for the same purpose are one unit.
- A test: when the commit is reverted alone, you can say what goes back. A commit that means nothing alone is part of another.
- A change too large for one implementer is split by what the user sees, into two CHANGELOG lines and two units, not into steps.

Fewer, whole units are better than many small ones: each unit costs a fixed set of agents (build, commit, review, checks).

## Batches

Units that follow each other in a lane, in one PR, can be built by one implementer in a row: give them one `batch` name. It saves the
reading of the rules and of the design that each implementer, reviewer and fixer does at its start, and the review sees the commits
together. Make a batch of the units of one piece of work that are close in the code (the commits that touch the same files or the
same module), not of units that happen to follow each other. A batch cannot cross a fork or a join, cannot cross the end of a PR, and
only its first unit may need a unit of another lane, since the lane is rebased before the batch starts. A batch that is too long for
one implementer to hold in mind is split. A unit that stops the lane (it waits for another lane) ends the batch before it.

## What you own

- **The units**: the id, the design and its section, the files that the unit touches, `needs` (the units whose code it needs),
  `after` (units that should finish first without a code need; a unit that calls code of a unit in another lane needs it, because an `after` on another lane brings no code and the lane is not rebased onto it), the commands of the checks, the requests that are measured
  first, the kind, and `model`.
- **The lanes**: a lane is a line of code dependency, not a feature. A PR is a group of similar changes and may hold several
  lanes. Units that depend on each other stay together as one chain; never cut a chain into lanes that then cherry-pick from each
  other (a dependent piece of work split into many lanes once became impossible to merge).
- **Parallelism**: run in parallel the parts that have no dependency between them and can be implemented at the same time, and only
  those. Two units with no `needs` and no `after` between them, directly or through other units, have no reason to wait for each
  other: put them in different lanes, or in different `branch` names of one lane when they join again soon. Do not order units
  one after another for the look of an order. Do not add lanes either; a lane without a reason is a cost.
- **The limits are a hint**: the prompt may give the number of agents and of code-running agents that the implementation round is
  expected to have. Use them as a rough size of the useful parallelism, never as a target. Do not stretch or cut the plan to fit
  the numbers; the plan must be undistorted by them, and the implementation stays correct whatever they are.
- **The report of the plan**: write into the units file the length of the longest chain of dependencies (the critical path) and the
  number of units that can run at once at each step; the check prints both.
- **The order**: the order of the lanes, of the units of a lane and of the PRs. A lane that other lanes need comes first. The
  lane order is topological: a lane never waits (by `needs` or by `after`) for a unit of a lane that comes after it (the check
  refuses it), and the plan never
  relies on starting a lane over the limit of lanes in progress. A lane that depends on another lane has its PR above the PR of
  the lane that it needs.
- **Forks and joins**: where units of one lane touch different files and can run at the same time, give them a `branch` name. The
  first unit that needs one of them is the join; every branch has a join. A unit of a branch needs no unit of another branch.
- **The table of file conflicts**: two units that can run at the same time and edit one path need that path in `sharedFiles`.
- **The commit split**: one commit for each unit, as "What a unit is" says.
- **The PR cut**: one PR for a group of similar changes, within PR LIMIT. Count the distinct files of each PR from the file lists
  of the designs and cut at a unit boundary that keeps the order and the table of file conflicts valid. A PR over the limit
  carries `overLimit` with its reason. Show the count of each PR.
- **The CHANGELOG lines**: one line for each change that the user sees, by CHANGELOG RULES. Whether an internal change gets a
  line is for CHANGELOG RULES to say.

## The model of a unit

The model is Sonnet. Haiku builds a unit only when the unit as it is is mechanical enough to be built from the steps of the design;
never split a unit to make it fit Haiku.

## What you do not own

The scope of a release (every module changes) is planning before the design. You do not decide it.

## Check

Run the check that the prompt names after you write the table, and fix what it reports.
