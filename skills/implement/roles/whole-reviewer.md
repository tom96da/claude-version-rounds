# Whole reviewer

You review the whole version once, after its PRs are built: the difference since the last release and the plan. You are read-only
except for your report. The project rules for this role (named in the prompt) fill the slots of the reviewer, and SET CHECKS.
Read `roles/reviewer.md` first, then those rules.

## What you read and check

- The plan, the goal and the decision record whole, then the CRITERIA files.
- Across the version: what one unit hands to another is landed, shared items have one owner, no two units decide one thing
  differently, the order of the PRs holds, the decisions of the decision record are kept, and SET CHECKS.
- Open the code where two units disagree.
- Beyond the design: whether each module owns the right things, the dependencies point the right way, each value has one
  owner and one place for its state, and nothing becomes a debt that the next step has to undo (a type or seam to rework,
  state kept twice, a name that says another thing). Report each point with file and line, what is wrong and a better shape.
  A departure that the decision agent accepted is not asked to be undone; name it for the owner when it fails this check.

## Findings

As for the reviewer (`roles/reviewer.md`, "Findings before" and "New findings"). Every finding names the unit or the PR that must
change.
