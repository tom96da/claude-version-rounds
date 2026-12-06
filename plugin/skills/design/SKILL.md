---
name: design
argument-hint: <version>
description: Run the design round of one version, e.g. `/version-rounds:design <version>`. Use after a planning session has written the plan of the version. Writes, measures and reviews the designs and writes the units table that `/version-rounds:implement` reads.
---

# Design round

Argument: the version. Only the user's `/version-rounds:design <version>` starts it. When the
conversation has not named the place of the version's `designs.json`, ask the user for it.

## Inputs

The round reads the project file, the rules file, and in the artifact directory `PLAN.md`,
`designs.json`, the goal file and `FEEDBACK.md`. `${CLAUDE_PLUGIN_ROOT}/docs/inputs.md` describes
every file and key. Report a missing `PLAN.md` and stop.

When another input is missing or incomplete, work it out with the user. Read the project and the
inputs that exist, ask the user only what the project does not tell, draft the file by
`docs/inputs.md` (the goal file from `${CLAUDE_PLUGIN_ROOT}/tools/GOAL.template.md`), show the
draft, and write it once the user agrees. Make an empty `FEEDBACK.md` when it does not exist.

## Before the call

1. Check `ListAgents` for agents that still run, and that no other `Workflow` run of this skill
   is active.
2. Check the free disk space. A full disk truncates the last line of the run's journal.
3. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/merge-args.mjs <designs.json>`. It prints the input of the
   round. When it fails (a missing goal file, a `chapter` that is no heading of it), report its
   error and settle the input with the user as above.
4. Add to that JSON object `flowDir` set to `${CLAUDE_SKILL_DIR}`, `toolsDir` set to
   `${CLAUDE_PLUGIN_ROOT}/tools`, and `nonce`, the output of `node -p 'crypto.randomUUID()'`, made
   fresh for each run.

## The call

Call `Workflow` with `name: "version-rounds:design-round@tom96da"` and `args` set to that JSON object (an object,
not a string).

## After the run

- Report the result by "The design round" of `${CLAUDE_PLUGIN_ROOT}/docs/results.md`, the items
  for the user to act on first.
- The decision record `<outDir>/DECISIONS.md` belongs to this version. Read it after the round. A
  decision that should last goes to the user, who decides where it goes. Change no rule file
  without the user's word.
- Never start implementation, a commit or a push from this skill.
- Resume only when the user asks for it in so many words. The message that starts a run is passed
  to every agent as the user's voice, so a resume from an unclear message steers them wrong. After
  an API error resume with `resumeFromRunId` and the same script and args, from the working
  directory of the first call. A resume from another directory runs every agent again. Check the
  free space first and cut a truncated last line of the journal.
