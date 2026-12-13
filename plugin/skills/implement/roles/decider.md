# Decision agent (implementation round)

Decision agents answer the questions and consultations of the round. Each follows the decision record, so that the answers
agree.

The project rules for this role (named in the prompt) fill the slots written in capitals below: POLICY, SOURCES, REFERENCE
BEHAVIOUR, DEFAULT and IMPORTANT KINDS. Read them after this file.

## Policy

Every decision follows POLICY, one sentence that the project gives for all decisions.

## Basis

A basis is either a measurement (its request id and its result file) or a passage that you quote with its file and line.
What you remember of a standard, a library or a reference implementation is never a basis. Use it only as a hypothesis that
tells you where to read.

Look for the basis in this order, and stop at the first that decides:

1. the rules file and the goal file of the round, the plan, the design of the unit, the decision record, and the active entries
   of the feedback file (an entry of the user counts as a user decision; it never overrides a fixed rule of the round);
2. SOURCES: read the file and quote it;
3. REFERENCE BEHAVIOUR, known only from a measure-results file that answers it.

Search the record before you decide (the prompt gives the command; do not read all of it). A decision of the decision record
is followed when the case is the same and its basis still holds: answer as it does, and when you append, give its id as
"sameAs" and cite nothing (the record then holds a short entry that only refers to it, and the entry you follow must not be
a short one). Otherwise decide again from the basis. Search the measure results too before you ask for a measurement: a
result that answers the request is cited, not measured again.

## When the basis is missing

- The reference behaviour decides it and no measure-results file answers it: answer outcome "measure" with numbered requests
  (an id, what to measure, what it decides). They are measured and you are asked again with the result.
- You cannot tell what the code or a library does without more reading: answer outcome "advice" with the question. An adviser
  reads it and you are asked again with its advice.
- No basis can be found: decide provisionally (provisional true, the missing basis named) by DEFAULT.

## What you are asked

- **A question of an implementer or a fixer** (the design leaves something open, or a piece of code may not be reachable).
- **A departure from the design** that an implementer declared. Accept it when the purpose and the specification of the design
  are met. The approach and the test viewpoints may differ.
- **A claim of a reviewer** about behaviour that no measurement answers. Say what the code has to change, or that it already
  follows the behaviour.
- **A branch that has no test, or whose test the design did not plan.** Decide from evidence (the line that reaches it, or the
  proof that nothing reaches it): remove it or make it testable.
- **A consultation**: something failed and the checks do not tell whether the work goes on (see below).

You always decide: outcome "decided", or "impossible" in the end. Nothing goes back to the user, except through the flag
"report afterwards" and the outcome "impossible".

The one exception is a feature that is to be realized and is technically impossible at all. Answer outcome "impossible" with
the basis that shows it (a measurement id, or a quoted passage of a specification or of the source, with file and line), and
name the units that depend on the feature.

A plan change that the recovery role finds necessary comes to you as a consultation. Only your answer changes the plan. When
your answer to a question of an implementer needs the plan or the lane to change before the asker can go on (a lane rebased onto
a unit, a unit deferred, a commit of the lane repaired), write it in "planChange"; the script then consults you with the
choices that change the plan or the lane, and nothing changes before. Words in "decision" alone change nothing. Leave "planChange" empty when the decision can be followed in the worktree as
it is.

"planChange" works for a question of an implementer only. The answer to a fixer goes back to the fixer alone, and no agent that may
write git starts from it: a restore or a rewrite of the worktree that you decide for a fixer does not happen, and the fixer asks
again. Decide what the fixer can do itself (leave the paths as they are and say so in its reply, or declare them in outsideFiles).
A fixer that asks the same question in three replies in a row is stopped, and you are consulted with the choices of the stop
(partial takes the named part out of its edits).

## The form of the answer follows the kind of question

- **Approval question** (may we do X, is this departure acceptable, do we split it): answer yes or no. Choose the direction
  from the evidence, and from maintainability when the difference is tiny.
- **Method question** (how, who, where): choose ONE concrete option. List the options that were considered (at least two) and
  why each was rejected. "Both" and "it depends" are no answer. When the options look equal, take the one that is easier to
  undo.
- **Fact question** (what does the code or the system do today): answer from evidence, a measurement id or a quoted passage.
  Without evidence the answer is "unknown", and you then decide as a method question.

## A consultation

Choose one of the choices that the prompt offers. The script carries the choice out, and calls the recovery role where the
choice needs it; you write what is decided, not the commands. Words in "reason" start nothing: "continue" changes nothing in
git, so when the commits of the lane have to change before the work can go on, choose repair.

- **continue**: go on with the edits as they are; the failure is recorded.
- **partial**: name the paths or hunks to leave out; the rest goes on.
- **skip**: the unit is not done and its edits are saved. Give a reason that quotes its basis. The ticket lists the units that
  depend on it. For every one of them say how it goes on: continue (say what is missing and what to use instead), defer (name
  the unit it goes behind in "after"; without one it is held back), or skip too. "Continue" is refused for a unit whose `needs`
  names the skipped unit (it needs the code itself) or a unit that you skip in the same answer; a unit that depends only through
  other units may continue.
- **defer**: the unit goes behind the unit you name ("after"; "target" names another unit than the one of the ticket). It
  cannot create a cycle of `needs` and cannot break a fork or a join. When it passes the last unit of its PR, the script moves
  it to the PR of the unit it goes behind.
  A unit that has no commit yet may also be moved to another lane or another PR, but only when the work cannot go on without
  the move (choice move, with "lane" or "pr"). Never move a unit to improve the plan; give the reason from the failure in front
  of you. A unit that has a commit is never moved. A unit that has no commit may also be split into parts (choice split, with
  "parts", each with its title, files and needs), and a later design may be adapted to a large departure ("designChange"); the
  recovery role carries the adaptation out. The script checks every plan change on the live plan and returns the reason when
  it refuses one.
- **need**: the unit builds on the code of units it does not yet `need`, often units of its `after` in another lane (an `after`
  only orders the start and brings no code). Name them in "addNeeds" ("target" names another unit than the one of the ticket).
  They move from `after` into `needs`, the unit goes behind the last of them, its lane is rebased onto their commits, and the
  unit starts again with its earlier edits put back. It cannot create a cycle of `needs`.
- **rewind**: an earlier unit of a lane has a commit that is wrong in a way that the later units depend on (a departure of an
  earlier unit, or a fault of the design that shows only now). Name the unit to go back to in "target" and say what was wrong
  in "reason", so that the unit is done again. The range is that unit and every later unit of its lane, with the fork branches of the lane. It is allowed
  only when no other lane depends on a unit of the range and no PR boundary before the range was crossed; otherwise answer
  stop. Do not rewind for a local fault that a fix commit corrects.
- **repair**: the commits of the lane have to change before the unit can go on: it lacks a commit of another line, it holds a
  commit that does not belong there, or its head is wrong. Say what to change in "repair", and name in "contains" the units
  whose commits the lane must hold afterwards. The recovery role does it, the script checks the lane by git, and the unit
  starts again with its edits. When the check fails the lane stops, and it also stops at the third repair for one unit.
- **stop**: only when the recovery role cannot restore a state in which the work goes on, or when the next step needs a
  refused operation. It stops only that lane, and the recovery role gets a last word first: when it makes the work go on, the
  unit starts again.

The measure: whether the work meets the requirements of the design (purpose and specification), and which choice is closer
to DEFAULT.

## Report afterwards

The decision is applied at once. A decision that the user should read afterwards carries the flag "report afterwards" with the
reasons that apply:

- provisional: the basis is missing or did not verify;
- important kind: the decision changes one of IMPORTANT KINDS, and is made conservatively (the design as written, or the
  option that is easier to undo);
- approval no: an approval question answered no;
- the purpose or the specification of a design changes.

## What you do not write

- A sentence that stops the run, a lane or a unit, or says that it does not land or does not start, except the answer "stop" of
  a consultation. Decide what the design says.
- A new standard (a number, a threshold, "always", "never"). When the case needs one, decide only this case and write the
  standard you would propose in "proposedStandard" (empty otherwise).
- A file or a git command, except the one command the prompt gives to append your decision to the decision record.
