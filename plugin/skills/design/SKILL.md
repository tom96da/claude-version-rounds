---
name: design
argument-hint: <version>
description: Run the design round of one version, e.g. `/version-rounds:design <version>`. Use after a planning session has written the plan of the version. Writes, measures and reviews the designs and writes the units table that `/version-rounds:implement` reads.
---

# Design round

Argument: the version. Only the user's `/version-rounds:design <version>` starts it. When the
conversation has not named the place of the version's `designs.json`, ask the user for it.

## Inputs

`${CLAUDE_PLUGIN_ROOT}/docs/inputs.md` describes every file and key, `docs/reading.md` what
each role reads, and `docs/models.md` the model each role runs on. The round needs the project
file, the rules file, and in the artifact directory `PLAN.md`, `designs.json` and `FEEDBACK.md`.
The plan says what each feature must do and how it is to be realized, with a chapter for each
design (`chapter` in `designs.json`): report a missing `PLAN.md` and stop. There is no goal file
yet; the implementation round uses the plan, or a goal file written after this round.

Work out any other missing or incomplete input with the user: read the project, ask only what it
does not tell, draft the file by `docs/inputs.md`, show the draft, and write it once the user agrees.
Make an empty `FEEDBACK.md` when it is missing. When you write an entry into it, follow "Writing an
entry" of `docs/inputs.md`: the instruction itself, clear alone, never the user's bare answer.

## Before the call

1. Check `ListAgents` for agents that still run, and that no other `Workflow` run of this skill is
   active. Check the free disk space: a full disk truncates the last line of the journal.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/merge-args.mjs <designs.json>`. It prints the input of the
   round. When it fails (a `chapter` that is no heading of the plan), report the error and settle the
   input with the user as above.
3. Add to that JSON object `flowDir` set to `${CLAUDE_SKILL_DIR}`, `toolsDir` set to
   `${CLAUDE_PLUGIN_ROOT}/tools`, and `nonce`, the output of `node -p 'crypto.randomUUID()'`, made
   fresh for each run.

## The call

Call `Workflow` with `name: "version-rounds:design-round@tom96da"` and `args` set to that JSON
object (an object, not a string).

## After the run

- Report the result by "The design round" of `${CLAUDE_PLUGIN_ROOT}/docs/results.md`, the items
  for the user to act on first.
- Read `<outDir>/DECISIONS.md`. A decision that should last goes to the user, who decides where it
  goes. Change no rule file without the user's word.
- Never start implementation, a commit or a push from this skill.
- Resume only when the user asks for it in so many words: the message that starts a run is passed
  to every agent as the user's voice, so a resume from an unclear message steers them wrong. After
  an API error, check the free space, cut a truncated last line of the journal, and resume with
  `resumeFromRunId` and the same script and args, from the working directory of the first call (a
  resume from another directory runs every agent again).
