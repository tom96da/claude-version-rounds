---
name: implement
argument-hint: <version>
description: Run the implementation round of one version, e.g. `/version-rounds:implement <version>`. Use after the design round has written the designs, UNITS.md and units.json of the version. Builds and reviews the units on local lane and PR branches, and pushes nothing.
---

# Implementation round

Argument: the version. Only the user's `/version-rounds:implement <version>` starts it. When the
conversation has not named the place of the version's `designs.json`, ask the user for it.

## Inputs

The round reads the project file, the rules file, and in the artifact directory `PLAN.md`, the
design files, `UNITS.md`, `units.json`, the goal file and `FEEDBACK.md`.
`${CLAUDE_PLUGIN_ROOT}/docs/inputs.md` describes every file and key. Report a missing `PLAN.md`
or design file and stop.

When another input is missing or incomplete, work it out with the user. Read the project and the
inputs that exist, ask the user only what the project does not tell, draft the file by
`docs/inputs.md`, show the draft, and write it once the user agrees. This round needs every key of
the project file and a list for every role of `implRoles`. Make an empty `FEEDBACK.md` when it
does not exist.

## Before the call

1. Copy the places from `designs.json` into `units.json`: `root`, `outDir`, `goal`, `rulesFile`,
   `projectFile`, and `designs` with the `file` and the `chapter` of each design.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/check-units.mjs <root>/<outDir>/units.json <root>`. When
   `ok` is false, report every error and settle the table with the user. Report the warnings in
   one line.
3. When `<outDir>/DECISIONS.md` does not exist, create it with the line
   `# Decisions of the implementation round of <version>`. Never delete or shorten it.
4. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/merge-args.mjs --impl <root>/<outDir>/units.json >
   <root>/<outDir>/impl-args.json`. When it fails, report its error and settle the input with
   the user.
5. Add to `impl-args.json` `flowDir` set to `${CLAUDE_SKILL_DIR}`, `toolsDir` set to
   `${CLAUDE_PLUGIN_ROOT}/tools`, and `nonce`, the output of `node -p 'crypto.randomUUID()'`, made
   fresh for each run. A resumed run keeps the nonce of the run it resumes.
6. Check `ListAgents` for agents that still run, and that no other `Workflow` run is active. Check
   `git worktree list`, `git branch --list 'lane/<version>/*'`, `git for-each-ref refs/rounds/<version>/` and the branches of `prs`
   for what an earlier run of this version left. A fresh run fails on any of them. Report what is
   left and stop. The user decides to resume (see "Resuming an earlier run") or to remove it.
7. Check the free disk space. A full disk truncates the last line of the run's journal.

## Resuming an earlier run

Only when the user asks for it in so many words. The journal of a stopped run rarely serves a
resumed run, because the calls of the lanes start in a different order each time and the cache
holds only the longest unchanged prefix. Build `done` from what the run left instead:

1. Find the journal of every earlier run of this version, `subagents/workflows/<run id>/journal.jsonl`
   under the transcript directory that `Workflow` returned, and the `<outDir>/impl-done.json` of the
   last resume if it exists.
2. Run `node ${CLAUDE_PLUGIN_ROOT}/tools/make-done.mjs <outDir>/units.json <root> --base <base>
   --journal <journal>... [--done <outDir>/impl-done.json]`. It reads the journals (a unit is done
   when its `record` and `clean` have a result) and the lane branches (the commit of a unit is the
   one with its recorded subject, or, when a review reworded it, the commit that follows the unit
   before it and changes the files of the unit), and changes nothing. A committed unit that went no further
   carries `at`, the step it resumes at; a PR the earlier run finished comes in `donePrs`, the units of other lanes that each line holds already in `covered`, the fork lines that exist in `madeLines` and the commit a rebased lane sits on in `baseOf`.
3. Write its `done`, `donePrs`, `covered`, `madeLines` and `baseOf` to `<outDir>/impl-done.json` and into `impl-args.json`. Keep the
   `extra` of a unit as the tool leaves it unless a note says a submodule commit of the unit sits
   below its commit: then set `extra` to `<parent>..<last of those commits>`.
4. A lane in `unfinished` holds commits above its last finished or resumable unit, and a unit
   with `at` resumes only when its commit is the head of its lane. Tell the user the lane, the
   commits and the `git status` of its worktree, and ask before anything is changed. With the
   user's word, save the uncommitted edits as a patch, keep the commits on a
   `refs/rounds/<version>/rewind/<unit>` reference (`git update-ref`) and reset the lane to that commit. A resume at `review` has lost
   the deviations the implementer declared.
5. Write what was done, as a dated entry, into `FEEDBACK.md` of the version (the finished units
   with their lanes, the rewound commits and their backups), since every agent reads it.

## The call

Call `Workflow` with `name: "version-rounds:implement-round@tom96da"` and `args` set to the whole content of
`impl-args.json` as a JSON object (an object, not a string).

## After the run

- The round deletes the backup of each lane that ended well. What stays are references under `refs/rounds/<version>/`, local
  only and not pushed: the backup of a lane that stopped or whose recovery failed, and one for each rewind. Tell the user how
  to list them (`git for-each-ref refs/rounds/`) and how to remove them once they are not needed
  (`git for-each-ref --format='%(refname)' refs/rounds/<version>/ | xargs -n1 git update-ref -d`).
- Report the result by "The implementation round" of `${CLAUDE_PLUGIN_ROOT}/docs/results.md`, the
  items for the user to act on first.
- The decision record belongs to this version. Read it after the round. A decision that should
  last goes to the user, who decides where it goes. Change no rule file without the user's word.
- Never push, never open a PR and never commit on `main` from this skill. Those wait for the
  user's word after the review.
- Resume only when the user asks for it in so many words. The message that starts a run is passed
  to every agent as the user's voice, so a resume from an unclear message steers them wrong (a
  stray message once stopped every PR). After an API error or a full disk resume with
  `resumeFromRunId`, the same script and the same args. Before every resume, `cd` to the working directory of the first call (a resume from
  another directory runs every agent again), check the free space, cut a truncated last line of
  the journal, and look at `git worktree list`. A changed prompt runs only that agent again.
- Stop and wait for the user on a lane that the script stopped, a decision in `reportAfterwards`,
  `impossible`, an error in the design documents, the same failure again (3 or more consultations
  for one unit), anything that needs a write to `main`, the user's checkout or the remote, and
  anything unexpected outside the run directories. Never `TaskStop` the run, delete a branch or a
  worktree during the run, loosen a test or a review criterion, or undo anything without the
  user's word.
