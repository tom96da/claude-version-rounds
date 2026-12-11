---
name: implement
argument-hint: <version>
description: Run the implementation round of one version, e.g. `/version-rounds:implement <version>`. Use after the design round has written the designs, UNITS.md and units.json of the version. Builds and reviews the units on local lane and PR branches, and pushes nothing.
---

# Implementation round

Argument: the version. Only the user's `/version-rounds:implement <version>` starts it. When the
conversation has not named the place of the version's `designs.json`, ask the user for it.

## Inputs

`${CLAUDE_PLUGIN_ROOT}/docs/inputs.md` describes every file and key, `docs/reading.md` what
each role reads, and `docs/models.md` the model each role runs on. The round needs the project file (every key), the rules file (a list for every
role of `implRoles`), and in the artifact directory `PLAN.md`, the design files, `UNITS.md`,
`units.json`, the goal file (or the plan) and `FEEDBACK.md`. Report a missing `PLAN.md` or design
file and stop.

Work out any other missing or incomplete input with the user (read the project, ask only what it
does not tell, draft the file by `docs/inputs.md`, show it, write it once the user agrees). Make an
empty `FEEDBACK.md` when it is missing. When you write an entry into it, follow "Writing an entry" of
`docs/inputs.md`: the instruction itself, clear alone, never the user's bare answer.

## Before the call

1. Copy `root`, `outDir`, `rulesFile`, `projectFile` and `designs` (the `file` and `chapter` of each)
   from `designs.json` into `units.json`. Set `goal` to `<outDir>/GOAL.md` when it exists, and the
   `chapter` of each design to its heading there; otherwise to `<outDir>/PLAN.md`, which serves as
   the goal file (tell the user so in one line; they may write a narrower `GOAL.md` from
   `${CLAUDE_PLUGIN_ROOT}/tools/GOAL.template.md`). The round does not check that a `GOAL.md` and the
   designs agree: check it yourself and settle any difference with the user.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/check-units.mjs <root>/<outDir>/units.json <root>`. When
   `ok` is false, report every error and settle the table with the user; report the warnings in one
   line.
3. Create `<outDir>/DECISIONS.md` with the line `# Decisions of the implementation round of
   <version>` when it is missing. Never delete or shorten it.
4. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/merge-args.mjs --impl <root>/<outDir>/units.json >
   <root>/<outDir>/impl-args.json`. When it fails, report its error and settle the input.
5. Add to `impl-args.json` `flowDir` set to `${CLAUDE_SKILL_DIR}`, `toolsDir` set to
   `${CLAUDE_PLUGIN_ROOT}/tools`, and `nonce`, the output of `node -p 'crypto.randomUUID()'`, made
   fresh for each run (a resumed run keeps the nonce of the run it resumes).
6. Check `ListAgents` for agents that still run, and that no other `Workflow` run is active. Check
   `git worktree list`, `git branch --list 'lane/<version>/*'`, `git for-each-ref refs/rounds/<version>/`
   and the branches of `prs` for what an earlier run of this version left: a fresh run fails on any
   of them. Report what is left and stop; the user decides to resume or to remove it. Check the free
   disk space: a full disk truncates the last line of the journal.

## Resuming an earlier run

Only when the user asks for it in so many words: the message that starts a run is passed to every
agent as the user's voice, so an unclear one steers them wrong. The journal of a stopped run rarely
serves a resume (the lanes start their calls in a different order each time): build `done` from what
the run left.

1. Find the journals of the earlier runs, `subagents/workflows/<run id>/journal.jsonl` under the
   transcript directory that `Workflow` returned, and the `<outDir>/impl-done.json` of the last resume.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/make-done.mjs <outDir>/units.json <root> --base <base>
   --journal <journal>... [--done <outDir>/impl-done.json]`. It changes nothing. It prints `done`,
   `donePrs`, `covered`, `joined`, `madeLines` and `baseOf` (what each means is in `docs/inputs.md`,
   "Resuming"), the `unfinished` lanes and its `notes`.
3. Write the six keys to `<outDir>/impl-done.json` and into `impl-args.json`. Keep each `extra` as
   the tool leaves it, unless a note says a submodule commit sits below the unit's commit: then set
   it to `<parent>..<last of those commits>`.
4. A lane in `unfinished` holds commits above its last finished or resumable unit (a unit with `at`
   resumes only when its commit is the head of its lane). Tell the user the lane, the commits and the
   `git status` of its worktree, and ask before anything is changed. With the user's word, save the
   uncommitted edits as a patch, keep the commits on a `refs/rounds/<version>/rewind/<unit>`
   reference (`git update-ref`) and reset the lane to that commit. A resume at `review` has lost the
   deviations the implementer declared.
5. Write what was done, as a dated entry (by "Writing an entry" of `docs/inputs.md`), into
   `FEEDBACK.md` (the finished units with their lanes, the rewound commits), since every agent reads it.
6. After an API error or a full disk, resume with `resumeFromRunId`, the same script and args. Before
   every resume, `cd` to the working directory of the first call (another directory runs every agent
   again), check the free space, cut a truncated last line of the journal and look at
   `git worktree list`. A changed prompt runs only that agent again.

## The call

Call `Workflow` with `name: "version-rounds:implement-round@tom96da"` and `args` the whole content
of `impl-args.json` as a JSON object (not a string).

## After the run

- Report the result by "The implementation round" of `${CLAUDE_PLUGIN_ROOT}/docs/results.md`.
- Read `<outDir>/DECISIONS.md`. A decision that should last goes to the user, who decides where.
  Change no rule file without the user's word.
- The round deletes the backup of each lane that ended well. The references that stay under
  `refs/rounds/<version>/` (local, not pushed: the backup of a lane that stopped or whose recovery
  failed, one for each rewind) are listed by `git for-each-ref refs/rounds/`; tell the user, and that
  `git for-each-ref --format='%(refname)' refs/rounds/<version>/ | xargs -n1 git update-ref -d`
  removes them.
- Each commit of a unit carries the trailer `Round-Unit: <id>`, which a later run finds it by. A
  complete round removes it. When `marks` says it was kept, tell the user; run the command it gives
  only on the user's word, when no run will follow.
- Never push, never open a PR and never commit on `main` from this skill. Those wait for the user's
  word after the review.
- Stop and wait for the user on a lane that the script stopped, a decision in `reportAfterwards`,
  `impossible`, an error in the design documents, the same failure again (3 or more consultations
  for one unit), anything that needs a write to `main`, the user's checkout or the remote, and
  anything unexpected outside the run directories. Never `TaskStop` the run, delete a branch or a
  worktree during it, loosen a test or a review criterion, or undo anything without the user's word.
