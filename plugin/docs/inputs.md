<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# Inputs

The files that the design round and the implementation round read. A project keeps the project
file and the rules file for every version, and each version has its own artifact directory.

## Places

`root` is the absolute path of the project. Every other place in these files is relative to `root`
or absolute. A file named in a list of the rules file is a path of the project.

## The artifact directory

The directory `outDir` holds the files of one version.

| File | Written by | Read by |
| --- | --- | --- |
| `PLAN.md` | the planning before the design round | both rounds |
| the goal file (`goal`) | the planning, from `tools/GOAL.template.md` | both rounds |
| `designs.json` | the planning | the design round, and the copy into `units.json` |
| `FEEDBACK.md` | the user, before and during a run | both rounds |
| the design files, `UNITS.md`, `units.json` | the design round | the implementation round |
| `DECISIONS.md` | the decision agent of each round | the user, after the round |

## The goal file

The goal file states what the version is for. It has the sections of the template: "Common goal"
(purpose, out of scope, decisions that hold), "Rules of this version" and "Designs" with one
chapter per design. A rule that holds for this version only goes into "Rules of this version". The
`chapter` of a design in `designs.json` is the full text of its heading, such as `A: Foo`, and the
rounds refuse a chapter that is no heading of the goal file.

## FEEDBACK.md

The user's remarks to the agents of a run. An entry holds a date, the user's words, a scope (all
designs or units, or the ones it names) and a status (active or applied). A later entry wins over
an earlier one that conflicts with it. The rounds copy the file at the start of each design round,
unit and PR stage, so an entry written during a run applies from the next one.

## The project file

A JSON file (`projectFile`) with the values, limits and tools of the project. Every key below is
required for the implementation round. The design round reads `askKinds.design` and the limits.

- `askKinds`: `{design, impl}`, the kinds of fact a designer (`design`) and an implementer or a
  fixer (`impl`) may ask the adviser for.
- `runDirPrefix`: the run directory is `<runDirPrefix><version without dots>`, an absolute path
  outside the project. It holds the worktrees, build output, checks and bench of a run, and nothing
  outside it is cleaned.
- `buildEnv`: the build environment given to every agent that builds, with `<target>` for the
  build output directory of its worktree.
- `formatCommands`: the formatters that an implementer and the committer run.
- `standards`: `{what, dir}`, a sentence subject for the standards of the field, and the directory
  under `root` that holds them as submodules.
- `standardsCommitPaths`: the paths besides `.gitmodules` that a commit adding a standards
  submodule may touch.
- `benchCpus`, `restCpus`: the cores of the bench and of every other heavy job, as lists for
  `taskset -c`.
- `benchOutputs`: the files that the bench build writes, in the order the bench run takes them.
- `checkSteps`: the step ids that the checks print. A step missing from a summary counts as failed.
- `tools`: the paths of the tools below.

The limits of the agents may also be set here, and `designs.json` or `units.json` overrides them
for one run. Each is a whole number of at least 1.

- `maxAgents`: the agents at once of any role, 4 by default.
- `maxExec`: of those, the agents whose role runs code. 2 by default, or `maxAgents` when that is
  smaller. A set `maxExec` may not exceed `maxAgents`.
- `maxOpus`, `maxFable`, `maxMeasure`: the Opus agents, the Fable agents and the measurement runs
  at once, 2, 1 and 3 by default.
- `maxAskRounds`: the rounds of asking the adviser for one call, no limit by default. Three replies of an implementer in a row that ask and bring no new change go to the decision agent whatever it is, and a unit that reported "blocked" or no changed path goes there too.
- `base`, `minFreeGB`, `cleanTarget`, `benchAlone` (implementation round) and `measureLoopMax`,
  `reconcilerModel` (design round): the settings of the sections below, which the project file may
  set as well; `designs.json` or `units.json` wins.
- `usageThreshold`: the percent of the 5-hour session at which no new agent starts, 90 by default,
  0 for no watch. A Haiku (phase Monitor, outside the limits above) runs `tools/usage-watch.mjs`,
  which reads `claude -p /usage`; at the threshold the round waits for the reset and goes on.
  Agents already running are not stopped.
- `usageWeekThreshold`: the percent of the week at which no agent starts again, 95 by default, 0
  for none. The round ends with `stopped` in its report once its running agents end, and it is
  resumed after the reset (see `results.md`).
- `planMaxAgents`, `planMaxExec`: the agents at once, and those that run code, that the
  implementation round is expected to have. The design round tells the units writer as a hint for
  the size of the useful parallelism, never as a target. Without them the round's own `maxAgents`
  and `maxExec` are told. They limit nothing in the design round, and the implementation round
  takes its own limits.

### The tools

Each tool is a script of the project, called with `bash` and the arguments shown.

- `checks`: `[ONLY="<step> ..."] [BASE_REF=<rev>] [STEP_TIMEOUT=<seconds>] bash <checks>
  <worktree> <build-dir> <out-dir> <label>`. Runs the whole-repo checks of the worktree, close to
  CI. `ONLY` reruns the listed steps, `BASE_REF` is the commit the work starts from, and exit 124
  of a step is its time limit. It writes `<out-dir>/<label>-<step>.log` per step and
  `<out-dir>/<label>.out` with one line `step <n> exit=<code> warnings=<count> : <command>` per
  step of `checkSteps`, then the line `DONE`. The exit code alone decides a step.
- `worktreeSetup`: `bash <setup> <repo> <worktree>`. Makes a fresh worktree ready to build and
  test, with the dependencies and copies of what the checkout holds outside git. Exit 0 means the
  worktree is ready.
- `benchBuild`: `[BUILD_CPUS=<cores>] bash <bench-build> <worktree> <build-dir> <out-dir>
  <bench-source>`. Builds the worktree and the bench app of the version, and writes the files of
  `benchOutputs` and `sha` (the HEAD that was built) into `<out-dir>`.
- `benchRun`: `bash <bench-run> <cores|-> <runs> <out-dir> <name>=<output>,<output>... ...`. Runs
  each build `<runs>` times, interleaved and pinned to the cores (`-` for unpinned), stops only its
  own processes, and writes `<out-dir>/summary.json` as
  `{"<name>": {"<scenario>": {"median": n, "spread": n}}}`.
- `regenerable`: a JSON file `{"maxDepth": n, "dirs": [names], "executablesIn": [names]}` naming
  the build output that the build cache restores or the build makes again. The clean after each
  unit removes every directory named in `dirs` and every executable without an extension in a
  directory named in `executablesIn`, down to `maxDepth` levels below the build output directory.

## The rules file

A JSON file (`rulesFile`) that names the project's rule files for each role. Every agent reads its
role file of the plugin (`skills/<round>/roles/<role>.md`), then `common`, then its role's list.

```json
{
  "common": ["<files every agent of both rounds reads>"],
  "roles": { "<design role>": ["<files>"] },
  "implCommon": ["<files every agent of the implementation round reads after common>"],
  "implRoles": { "<implementation role>": ["<files>"] }
}
```

A role file names slots in capitals, such as POLICY or FINISH COMMANDS, and the project's files of
that role fill them. The role file says what each slot means.

Design round:

- `decider`: POLICY, SOURCES, REFERENCE BEHAVIOUR, DEFAULT, IMPORTANT KINDS.
- `writer`: MEASURED BEHAVIOUR, MEASUREMENT TOOL, and a section "What a design holds".
- `reviewer`: CRITERIA, RULE FILES, MEASURED BEHAVIOUR, FINDING DEFINITION, SCORE ANCHORS.
- `wholeReviewer`: CRITERIA, MEASURED BEHAVIOUR, FINDING DEFINITION, SCORE ANCHORS, SET CHECKS.
- `measurer`: MEASUREMENT TOOL, TOOL RULES, ENVIRONMENTS, SCRATCH DIRECTORY, CHECK CODE DIRECTORY,
  WHEN NOT MEASURABLE HERE, HANDOUT RECIPIENT, HANDOFF GROUPS.
- `adviser`: SOURCES.
- `unitsWriter`: PR LIMIT, COMMIT RULES, CHANGELOG RULES.
- `fixer`, `reconciler`: no slots, and the lists are optional.

Implementation round:

- `implementer`: ENVIRONMENT, FINISH COMMANDS, SUPPRESSION MARKERS, SAFETY BOUNDARY and the
  project's lessons.
- `reviewer`: CRITERIA, RULE FILES, MEASURED BEHAVIOUR, FINDING DEFINITION, SCORE ANCHORS and
  REAL RUN.
- `wholeReviewer`: the slots of the reviewer, and SET CHECKS.
- `fixer`: BACKLOG RULES. The fixer reads the files of the implementer as well.
- `decider`: POLICY, SOURCES, REFERENCE BEHAVIOUR, DEFAULT, IMPORTANT KINDS.
- `adviser`: SOURCES, SUPPRESSION MARKERS, SAFETY BOUNDARY.
- `measurer`: MEASUREMENT TOOL, TOOL RULES, ENVIRONMENTS, SCRATCH DIRECTORY, CHECK CODE DIRECTORY,
  WHEN NOT MEASURABLE HERE, BENCH TOOLS, BENCH LAYOUT.
- `integrator`: INTEGRATION METHOD, COMMIT RULES.
- `recovery`: PROTECTED BRANCHES, WORKTREE FACTS, REGENERABLE FILES.
- `committer`: MESSAGE RULES, SCOPE RULE, PATHS KEPT OUT, TRAILER, NOTICE RULE.
- `diagnoser`: no slots.

Every role above needs a non-empty list, except the optional ones and the design
`measurer` of a run with `skipMeasure`. The entry `<outDir>/FEEDBACK.md` in `implCommon` stands for
the feedback copy of the unit or stage.

## designs.json

The input of the design round.

```json
{
  "version": "<version>",
  "root": "<absolute path of the project>",
  "outDir": "<artifact directory>",
  "goal": "<outDir>/GOAL.md",
  "rulesFile": "<the rules file>",
  "projectFile": "<the project file>",
  "decisions": "<the decisions the designs take as final>",
  "rules": { "common": [], "roles": {} },
  "designs": [
    { "letter": "A", "file": "A-name.md", "model": "opus", "chapter": "A: Name", "scope": "..." }
  ],
  "units": { "letter": "U", "file": "UNITS.md", "model": "sonnet", "scope": "..." }
}
```

- `root`, `outDir`, `goal`, `projectFile` and the `chapter` of every design are required. The
  units may have a `chapter`.
- `decisions` names the decisions that hold. Unset, they are the decisions of `PLAN.md`.
- `rules` adds rule files for this version to those of the rules file, in the same shape as
  `common` and `roles`.
- A design has a one-character `letter`, its `file` relative to `outDir`, the `model` of its
  writer (`opus` or `sonnet`) and a `scope`, what it holds and the decisions it follows. `U` is the
  letter of the units.

Optional keys, besides the limits of the project file:

- `skipWrite`: the designs exist, so no writer runs and every design starts at its first review.
- `skipMeasure`: no measurement runs and nothing is handed out to measure elsewhere.
- `measureLoopMax`: the upper bound of the measurement loop, in passes of one design. Unset, the
  loop ends when a pass answers nothing new. The project file may set it too (this file wins).
- `environments`: where the measurer runs. Unset, the rules of the measurer name them.
- `reconcilerModel`: the model that compares the designs for shared items, `sonnet` by default,
  or `opus`. The project file may set it too (this file wins).
- `criteria`: text that replaces the definition of a finding and the score anchors of the reviewer
  rules for this round.

## units.json

The input of the implementation round. The units writer of the design round writes it, and the
skill adds the places of `designs.json` to it before the call (`root`, `outDir`, `goal`,
`rulesFile`, `projectFile`, and `designs` with the `file` and `chapter` of each design).
`tools/check-units.mjs` checks every rule below and reports the errors and warnings.

```json
{
  "version": "<version>",
  "sharedFiles": ["<a path that two units that can run at once both edit>"],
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

A unit:

- `id`, `design` and its `section`, `lane` (letters, digits, `_` or `-`, not `integration`).
- `model`: `sonnet` or `haiku`, the model of its implementer.
- `kind`: `commit`, `measure` or `task`. A commit unit has a `title` and is in exactly one PR.
- `needs`: the units whose commits it needs. `after`: the units that finish first, without a need
  of their code.
- `files`: the paths it may change. `checks`: the commands its implementer runs.
  `measureRequests`: the ids of the measurement requests it runs first.
- `branch` (optional): a fork inside its lane. The first lane unit that needs a branch unit is its
  join, and a branch unit and its join are in one PR.
- `bench` (optional): `baseline` records the bench baseline, and `gate` measures the commit
  against it before its review.

The order of the table is the order of the work. A unit needs no unit later in its lane, a lane
waits for no lane that comes after it, a unit depends on no unit of a later PR, and with one lane
the PRs follow the order of its commits. A PR touches at most 100 files, or carries `overLimit`
with the reason.

Optional keys of a run, besides the limits of the project file:

- `maxLanes`, `maxUnits`, `maxHeavy`: the lanes in progress, the units running across all lanes
  and the heavy jobs (builds, checks, measurements, bench) at once, 4 each by default.
- `base`: the branch the lanes start from, `main` by default. The project file may set it too (this file wins).
- `done`: the units of an earlier run that have commits, `{"<unit>": {lane, sha, extra,
  subject}}`. They are not run again. Without `subject` the PR check expects the unit's `title`.
  `tools/make-done.mjs` builds it from the journals of the earlier runs and the lane branches; the
  skill describes the steps. A unit that is not a commit unit (kind measure or task) is not in
  `done` and runs again. An entry may carry `at` (`"review"`, `"checks"` or `"record"`): the commit is the
  head of its lane, and the unit runs from that step on. The `sha` and the `subject` of an entry are
  the ones its lane holds when `make-done` runs, not the ones of the journal: when a review of the
  unit reworded its commit or folded a fixup into it, `make-done` finds the commit by the commit
  before it on the lane and by the files of the unit, and says so in its notes. The resumed unit
  takes the parent of the head as the head before the unit, so the record names the commit that is
  there now. An input made before such a change, with the old `sha`, stops the unit at the resume
  ("is not the head of the lane"): run `make-done` again.
- `donePrs`: PRs that an earlier run built and reviewed, `{"<PR>": {commits: [{unit, sha,
  message}]}}`; their branches are taken as they are. Their units are in `done` without `at`. The
  last PR of the plan is always built.
- `covered`: the units of other lanes whose commits a line already holds, `{"<line>": ["<unit>", ...]}`
  (a line is a lane, or `<lane>+<branch>` for a fork branch). `tools/make-done.mjs` reads it from git
  (a unit is held when its commit is an ancestor of the head of the line, or the line has a commit
  with its subject, as a commit picked from another lane is a copy). Without it a resumed run
  integrates those units into the line again.
- `madeLines`: the fork lines (`<lane>+<branch>`) whose branch an earlier run made, so the last cleanup
  removes them too, also when all their units are done. `baseOf`: `{"<lane>": "<sha>"}`, the commit
  a lane sits on below its own commits when that is not the base branch (it was rebased onto other
  lanes); the history of the lane is checked from it. `tools/make-done.mjs` reads both from git.
- `ledger`: another path for the decision record.
- `benchFrom`: the bench app of an earlier version, copied when `<outDir>/bench` does not exist.
- `benchAlone`: `true` gives the bench the whole machine, unpinned from `benchCpus`. The project file may set it too (this file wins).
- `cleanTarget`: what the clean after each unit removes from the build output, `regenerable`
  (default, what `tools.regenerable` names), `all` or `none`. The project file may set it too (this file wins).
- `minFreeGB`: below this free space after a clean, the recovery agent cleans regenerable files
  and the lane stops when that is not enough. Unset, the free space is only logged. The project file may
  set it too (this file wins).
