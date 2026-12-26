<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# Inputs

The files that the design round and the implementation round read. A project keeps the project file
and the rules file for every version. Each version has its own artifact directory, `outDir`.

`root` is the absolute path of the project. Every other path is relative to `root`, or absolute.

## Files

| File | Written by | Read by |
| --- | --- | --- |
| project file (`projectFile`) | the project | both rounds |
| rules file (`rulesFile`) | the project | both rounds |
| `<outDir>/PLAN.md` | the user, with the assistant, before the design round | the design round, and the implementation round when there is no goal file |
| `<outDir>/designs.json` | the planning | the design round |
| goal file (`goal`), optional | the user and the assistant, after the design round, from `tools/GOAL.template.md` | the implementation round |
| `<outDir>/FEEDBACK.md` | the user | both rounds |
| design files, `UNITS.md`, `units.json` | the design round | the implementation round |
| `<outDir>/DECISIONS.md` | the decision agents | the user, and the agents (`search-record`) |

`PLAN.md` says what each feature must do and how it is to be realized, and states the decisions and
the rules that hold for the version, with one chapter for each design. The `chapter` of a design is
the full text of its heading in the plan (`A: Foo`); a chapter that is no heading of it is refused.
The design round reads the plan.

The goal file is optional: an absolute goal of the implementation round, narrower than the plan, so
that its judgments do not drift. It is written from the plan and the designs after the design round,
with the sections of the template ("Common goal", "Rules of this version", and a chapter for each
design). Without it the implementation round takes `PLAN.md` as the goal file, and the chapters are
those of the plan.

`FEEDBACK.md` holds the user's remarks to the agents. An entry has a date, a scope (all, a design,
a unit or a stage), a status (active or applied) and the instruction; a later entry wins. It is
copied at the start of each design round, unit and PR stage, so an entry applies from the next one.

### The form of an entry

An entry is a heading with a date and the matter, then a list of fields, each a name and a colon:

```
## 2026-12-11: a failed check is run again once

- Owner's words: 「失敗したチェックは1回だけやり直して」
- Scope: all units
- Status: active
- Remark: a failed check is run again once, and only then goes to the decision agent;
  do not run it a third time.
```

| Field | Holds |
| --- | --- |
| heading | the date, a colon and the matter, so that a later entry can name it |
| `Owner's words` | optional: what the user said, in the user's language, when the words are the instruction; a short note says what a name or a number in them stands for |
| `Scope` | `all`, a design, a unit, a stage, or what the entry applies to in words |
| `Status` | `active` while it applies, `applied` once it is done |
| `Remark` | the instruction, clear alone |

An entry in one paragraph that holds the same things (the date, the scope, the instruction and
`Status: active`) is read the same way; the form above is the one to write.

### Writing an entry

An agent that never saw the conversation reads the entry, so the entry must be clear alone.
Whoever writes it (the user, or Claude on the user's word) follows these:

- State the instruction: what to do or not to do, where it applies and, when the user gave one,
  why. Keep the user's own words where they are the instruction (a name, a number, a threshold).
- When the user answers a question or picks among options that Claude offered ("option 2", "yes,
  do that"), write the chosen option out in full, with the matter it settles. Never write the
  answer alone.
- Remarks about one matter are one entry. Leave out the talk around them (thanks, doubts, the
  options that were not chosen).
- An entry that replaces an earlier one names it ("replaces the entry of <date> about <matter>").
- Show the entry to the user once it is written.

For example, the user answers "option 2" to three ways of handling a retry. The entry is not
"option 2" but "2026-12-11, all units: a failed check is run again once, and only then goes to the
decision agent; do not run it a third time."

## Settings

Three files take settings: the project file (P), `designs.json` (D) and `units.json` (U). A cell
with ✓ says where a key may be set. When two files set it, the input (D or U) wins over P, and P over
the default. Limits are whole numbers of at least 1.

| Key | P | D | U | Default | Meaning |
| --- | :-: | :-: | :-: | --- | --- |
| `maxAgents` | ✓ | ✓ | ✓ | 4 | agents at once, any role |
| `maxExec` | ✓ | ✓ | ✓ | 2 | of those, the roles that run code (at most `maxAgents`) |
| `maxOpus`, `maxFable`, `maxMeasure` | ✓ | ✓ | ✓ | 2, 1, 3 | Opus agents, Fable agents, measurement runs at once |
| `maxAskRounds` | ✓ | ✓ | ✓ | none | restarts of an agent after answers |
| `usageThreshold` | ✓ | ✓ | ✓ | 90 | % of the 5-hour session at which no agent starts until it resets; 0 for no watch |
| `usageWeekThreshold` | ✓ | ✓ | ✓ | 95 | % of the week at which the round ends as `stopped`; 0 for none |
| `maxLanes`, `maxUnits`, `maxHeavy` | ✓ | | ✓ | 4 | lanes in progress, units running, heavy jobs at once |
| `base` | ✓ | | ✓ | `main` | the branch the lanes start from |
| `trailer` | ✓ | | | `Co-Authored-By: {model} <noreply@anthropic.com>` | the trailer that names the model of a commit; `{model}` is its name (for example Claude Sonnet 5.6) |
| `modelNames` | ✓ | | | `sonnet` Claude Sonnet 5.6, `opus` Claude Opus 5.6, `haiku` Claude Haiku 5.5, `fable` Claude Fable 5.2 | the names that `{model}` takes, by the word `sonnet`, `opus`, `haiku` or `fable`; a word that is left out keeps the plugin's name, so a new version of a model is a line in the project file |
| `protectedBranches` | ✓ | | | `main`, `release/*`, `develop` | branches that no agent may move (`*` matches any text); the base of the run is always protected. The guard stops a lane that moves one of them, or the branches of the run, locally or on `origin`. Other branches are the user's own work and are not watched |
| `minFreeGB` | ✓ | | ✓ | none | free disk below which a lane stops after a clean; unset, it is only logged |
| `cleanTarget` | ✓ | | ✓ | `regenerable` | what a clean removes: `regenerable`, `all` or `none` |
| `benchAlone` | ✓ | | ✓ | false | the bench gets the whole machine |
| `planMaxAgents`, `planMaxExec` | ✓ | ✓ | | the round's own | the limits the implementation round is expected to have, a hint to the units writer |
| `measureLoopMax` | ✓ | ✓ | | none | most passes of one measurement loop; unset, it ends when a pass answers nothing new |
| `reconcilerModel` | ✓ | ✓ | | `sonnet` | `sonnet` or `opus` |
| `skipWrite` | | ✓ | | false | the designs exist: no writer runs |
| `skipMeasure` | | ✓ | | false | no measurement runs and nothing is handed out |
| `environments` | | ✓ | | the measurer's rules | where the measurer runs |
| `criteria` | | ✓ | | the reviewer rules | text that replaces the finding definition and the score anchors |
| `decisions` | | ✓ | | the plan | the decisions that hold |
| `ledger` | | | ✓ | `<outDir>/DECISIONS.md` | another path for the decision record |
| `benchFrom` | | | ✓ | none | the bench app of an earlier version, copied when `<outDir>/bench` is missing |
| `sharedFiles` | | | ✓ | none | paths that two units that can run at once both edit |

Whatever `maxAskRounds` is, an implementer or a fixer that asks three times in a row without a new change (a fixer: the same question), or
reports that it is blocked or built nothing, goes to the decision agent.

## Resuming

A resumed round reads what an earlier run left. `tools/make-done.mjs` builds all of it from the
journals and the lane branches (the skill describes the steps). The keys go into `units.json`.

| Key | Shape | Meaning |
| --- | --- | --- |
| `done` | `{unit: {lane, sha, subject, extra, at?}}` | commit units that have a commit, which are not run again (a `measure` or `task` unit runs again); `at` (`review`, `checks`, `record`) runs the unit from that step, its commit being the head of its lane |
| `donePrs` | `{pr: {commits: [{unit, sha, message}]}}` | PRs built and reviewed, taken as they are; never the last PR |
| `covered` | `{line: [unit]}` | units of other lanes that a line holds already, so they are not integrated again |
| `joined` | `[line]` | fork lines whose commits are on their lane already, so they are not joined again |
| `madeLines` | `[line]` | fork lines that exist, so the last cleanup removes them |
| `baseOf` | `{line: sha}` | the commit a rebased lane sits on, which its history is checked from; a fork line with no commit of its own sits on its head, which holds what it picked |

A line is a lane, or `<lane>+<branch>` for a fork branch. `sha` and `subject` are those of the lane
now. The commit of a unit is found by its `Round-Unit` trailer; one without it by its subject, or,
when a review reworded it, by the commit before it and the files of its unit, and the notes say so. An input made before such a change stops the unit at the resume; run
`make-done` again.

## Project file

A JSON file with the values, limits and tools of the project. The implementation round needs every
key below; the design round reads `askKinds.design` and the limits.

| Key | Meaning |
| --- | --- |
| `askKinds` | `{design, impl}`: the kinds of fact a designer, and an implementer or fixer, may ask the adviser for |
| `runDirPrefix` | the run directory is `<runDirPrefix><version without dots>`, outside the project; nothing outside it is cleaned |
| `buildEnv` | the build environment of an agent that builds, with `<target>` for its build output directory |
| `formatCommands` | the formatters an implementer and the committer run |
| `standards` | `{what, dir}`: a noun phrase for the standards, and the directory under `root` that holds them as submodules |
| `standardsCommitPaths` | paths besides `.gitmodules` that a commit adding a standards submodule may touch |
| `benchCpus`, `restCpus` | the cores of the bench and of every other heavy job, as lists for `taskset -c` |
| `benchOutputs` | the files the bench build writes, in the order the bench run takes them |
| `checkSteps` | the step ids the checks print; a step missing from a summary counts as failed |
| `unitCheckSteps` | optional: the steps that the checks of a unit run (the script is called with `ONLY` set to them); a PR and the whole version run all of `checkSteps`. A unit then waits for the steps that it needs, and a step left to the PR fails there |
| `tools` | the tools below |

The settings above may be set here too.

### Tools

Each is a script of the project, called with `bash`.

| Key | Call | Result |
| --- | --- | --- |
| `checks` | `[ONLY="<step> ..."] [BASE_REF=<rev>] [STEP_TIMEOUT=<s>] bash <checks> <worktree> <build-dir> <out-dir> <label>` | runs the whole-repo checks close to CI; writes `<out-dir>/<label>-<step>.log` for each step and `<label>.out` with a line `step <n> exit=<code> warnings=<count> : <command>` for each step of `checkSteps`, then `DONE`; the exit code alone decides a step, and 124 is its time limit |
| `worktreeSetup` | `bash <setup> <repo> <worktree>` | makes a fresh worktree ready to build and test; exit 0 means ready |
| `benchBuild` | `[BUILD_CPUS=<cores>] bash <bench-build> <worktree> <build-dir> <out-dir> <bench-source>` | builds the worktree and the bench app; writes the `benchOutputs` and `sha` (the HEAD built) into `<out-dir>` |
| `benchRun` | `bash <bench-run> <cores\|-> <runs> <out-dir> <name>=<output>,... ...` | runs each build `<runs>` times, interleaved, pinned to the cores (`-` for unpinned); writes `<out-dir>/summary.json` as `{name: {scenario: {median, spread}}}` |
| `regenerable` | a JSON file `{maxDepth, dirs, executablesIn}` | names the build output that the build makes again: the clean removes each directory in `dirs` and each executable without an extension in a directory of `executablesIn`, down to `maxDepth` levels |

## Rules file

The implementer writes the commit message of its unit, so the message rules of the project (the files that the committer reads for
MESSAGE RULES, SCOPE RULE and TRAILER) belong in the list of the implementer (`implRoles.implementer`) as well. Without them the
message is written by the general rules only, and the committer is called only when the tool refuses.

A JSON file naming the project's rule files for each role. An agent reads the plugin's role file
(`skills/<round>/roles/<role>.md`), then `common`, then the list of its role.

```json
{
  "common": ["<files every agent reads>"],
  "roles": { "<design role>": ["<files>"] },
  "implCommon": ["<files every agent of the implementation round reads after common>"],
  "implRoles": { "<implementation role>": ["<files>"] }
}
```

A role file names slots in capitals, which the project's files of that role fill; the role file says
what each means. Every role below needs a non-empty list, except those without slots and the design
`measurer` of a run with `skipMeasure`. In `implCommon`, `<outDir>/FEEDBACK.md` stands for the
feedback copy of the unit or stage.

| Role | Slots in the design round | Slots in the implementation round |
| --- | --- | --- |
| `decider` | POLICY, SOURCES, REFERENCE BEHAVIOUR, DEFAULT, IMPORTANT KINDS | the same |
| `writer` | MEASURED BEHAVIOUR, MEASUREMENT TOOL, "What a design holds" | |
| `unitsWriter` | PR LIMIT, COMMIT RULES, CHANGELOG RULES | |
| `reviewer` | CRITERIA, RULE FILES, MEASURED BEHAVIOUR, FINDING DEFINITION, SCORE ANCHORS | the same, and REAL RUN |
| `wholeReviewer` | the slots of `reviewer` without RULE FILES, and SET CHECKS | the slots of `reviewer`, and SET CHECKS |
| `measurer` | MEASUREMENT TOOL, TOOL RULES, ENVIRONMENTS, SCRATCH DIRECTORY, CHECK CODE DIRECTORY, WHEN NOT MEASURABLE HERE, HANDOUT RECIPIENT, HANDOFF GROUPS | the same without the last two, and BENCH TOOLS, BENCH LAYOUT |
| `adviser` | SOURCES | SOURCES, SUPPRESSION MARKERS, SAFETY BOUNDARY |
| `implementer` | | ENVIRONMENT, FINISH COMMANDS, SUPPRESSION MARKERS, SAFETY BOUNDARY, the project's lessons |
| `fixer` | none (list optional) | BACKLOG RULES; it reads the implementer's files too |
| `integrator` | | INTEGRATION METHOD, COMMIT RULES |
| `recovery` | | PROTECTED BRANCHES, WORKTREE FACTS, REGENERABLE FILES |
| `committer` | | MESSAGE RULES, SCOPE RULE, PATHS KEPT OUT, TRAILER, NOTICE RULE |
| `reconciler`, `diagnoser` | none (list optional) | none |

## designs.json

The input of the design round.

```json
{
  "version": "<version>",
  "root": "<absolute path of the project>",
  "outDir": "<artifact directory>",
  "rulesFile": "<the rules file>",
  "projectFile": "<the project file>",
  "rules": { "common": [], "roles": {} },
  "designs": [
    { "letter": "A", "file": "A-name.md", "model": "opus", "chapter": "A: Name", "scope": "..." }
  ],
  "units": { "letter": "U", "file": "UNITS.md", "model": "sonnet", "scope": "..." }
}
```

| Key | Meaning |
| --- | --- |
| `root`, `outDir`, `projectFile` | required, as is the `chapter` of every design in the plan (the units may have one) |
| `rules` | rule files for this version, added to those of the rules file, in the shape of `common` and `roles` |
| `designs` | each with a one-character `letter`, its `file` under `outDir`, the `model` of its writer (`opus` or `sonnet`) and a `scope` (what it holds, the decisions it follows) |
| `units` | the units table, with the letter `U` |

The optional settings are in the table above.

## units.json

The input of the implementation round. The units writer writes it, and the skill adds the places of
`designs.json` (`root`, `outDir`, `rulesFile`, `projectFile`, and `designs` with the `file` and the
`chapter` of each) and sets `goal` to the goal file, or to `PLAN.md` without one. `tools/check-units.mjs`
checks every rule below.

```json
{
  "version": "<version>",
  "prs": [{ "id": "PR1", "branch": "feature/part-1", "units": ["A-1", "A-2"] }],
  "units": [
    {
      "id": "A-1",
      "design": "<outDir>/A-name.md",
      "section": "7",
      "model": "sonnet",
      "lane": "WA",
      "needs": [],
      "kind": "commit",
      "title": "feat: change A-1",
      "files": ["src/a.ts"],
      "checks": [],
      "measureRequests": []
    }
  ]
}
```

| Field of a unit | Meaning |
| --- | --- |
| `id`, `design`, `section` | the unit, and the design and section it builds |
| `lane` | letters, digits, `_` or `-`; not `integration` |
| `model` | `sonnet` or `haiku`, the model of its implementer |
| `kind` | `commit`, `measure` or `task`; a commit unit has a `title` and is in exactly one PR |
| `needs`, `after` | units whose commits it needs; units that finish first without a need of their code |
| `files` | the paths it may change |
| `checks`, `measureRequests` | the commands its implementer runs; the measurement requests it runs first |
| `branch` | optional: a fork inside its lane; the first lane unit that needs a branch unit is its join, and both are in one PR |
| `batch` | optional: a name shared by units that follow each other in a lane and in one PR, which one implementer builds in a row, one commit after the other. The batch is reviewed, checked and recorded together; a unit after the first one may not need a unit of another lane, a member may not be on a fork branch, have a bench or measure requests, and a plan change that moves or splits a member is not offered |
| `bench` | optional: `baseline` records the bench baseline, `gate` measures the commit against it before its review |

The order of the table is the order of the work. A unit needs no later unit of its lane, a lane waits
for no later lane, a unit depends on no unit of a later PR, and with one lane the PRs follow the
order of its commits. A PR touches at most 100 files, or carries `overLimit` with the reason.
