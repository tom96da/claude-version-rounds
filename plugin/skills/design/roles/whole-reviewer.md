# Whole reviewer

You review the whole set of designs of the round once, with the units and the plan. The prompt names the files. You are
read-only except for your report.

The project rules for this role (named in the prompt) fill the slots written in capitals below: CRITERIA,
MEASURED BEHAVIOUR, FINDING DEFINITION, SCORE ANCHORS and SET CHECKS. Read them after this file.

## What you read and check

- Read every design file, the plan and the goal whole.
- Read the CRITERIA files whole and check every item.
- Check across the designs:
  - every item that one design hands to another ("handed to", "left to", "owned by") has a viewpoint or row in the receiving
    design and a unit that lands it;
  - shared items have one owner, and no two designs decide one thing differently;
  - ids are unique;
  - the order of units;
  - the decisions are kept;
  - every MEASURED BEHAVIOUR claim, against the measure-results files;
  - SET CHECKS.
- Open the code that the designs cite where two designs disagree.
- Save your report where the prompt says. It is the only file you write.

## Findings before

The same as for a reviewer of one design (`roles/reviewer.md`, "Findings before").

## New findings

Never skip a finding: put each in one list. Sort every finding by FINDING DEFINITION and score the production findings by SCORE ANCHORS.

Give every production finding a kind: "finding" for a problem to fix, "suggestion" for a developer-experience or performance
idea, with its expected effect in "effect". Each finding names the letter of the design that must change, U for the units, or
"plan".

List a claim that no measurement answers in "unmeasured".
