---
name: design-round
description: Run the design round of one version, e.g. `/design-round <version>`. Use after a planning session has written the plan, designs.json and the goal file in the artifact directory. Writes the designs, measures the claims of the designs, reviews each design in its own rounds and ends with one Fable whole review.
---

# Design round

Argument: the version, for example `<version>`. Only the owner's `/design-round <version>` starts it.

## Before the call

1. Check that these exist in the artifact directory (`outDir` of `designs.json`, under `root`): `00-PLAN.md`, `designs.json`, and the goal file (`goal` of `designs.json`). The goal file states the common goal, the rules of this version and a chapter for each design; the owner writes it with an agent in a conversation before the run, from the template `GOAL.template.md` in `toolsDir`. A version has no rules file of its own: a rule for this version only goes into the section "Rules of this version" of the goal file. Report a missing file and stop.
2. Make an empty `FEEDBACK.md` in the artifact directory when it does not exist. The owner writes remarks into it before the run and while it goes. An entry holds a date, the owner's words, a scope (all designs or named designs) and a status (active, applied).
3. Read `designs.json`. Its shape:

```json
{
  "version": "<version>",
  "root": "<absolute path of the project>",
  "outDir": "<artifact directory, relative to root or absolute>",
  "flowDir": "<directory of this workflow, relative to root or absolute>",
  "toolsDir": "<directory of the tools both rounds share (merge-args.mjs, check-reads.mjs), relative to root or absolute>",
  "rulesFile": "<the project's rules file, relative to root or absolute>",
  "projectFile": "<the project's values, limits and tools, relative to root or absolute>",
  "goal": "<outDir>/GOAL.md",
  "decisions": "<where the decisions of the round are written>",
  "rules": { "common": ["<project rules file that every agent reads, for this version>"], "roles": { "decider": ["<project rules file of the decision agent>"], "writer": ["<project rules file of the writer>"], "reviewer": ["<project rules files of the reviewer>"], "wholeReviewer": ["<project rules files of the whole reviewer>"], "unitsWriter": ["<project rules file of the units writer>"] } },
  "designs": [
    {
      "letter": "A",
      "file": "A-name.md",
      "model": "opus",
      "chapter": "<the chapter of this design in the goal file>",
      "scope": "what the design holds and the decisions it follows"
    }
  ],
  "units": {
    "letter": "U",
    "file": "01-UNITS.md",
    "model": "sonnet",
    "scope": "what the units file holds: the units, their order, the file conflicts, the commit split, the PR cut, and what the rules of the project ask of it"
  }
}
```

`root`, `outDir`, `flowDir`, `toolsDir`, `projectFile`, `goal` and the `chapter` of every design are required (the units may have a `chapter`); a `chapter` is the text of a heading of the goal file (`root` absolute, the others relative to `root` or absolute). The project file names the kinds of fact a designer may ask the adviser for in `askKinds.design`. `maxAgents` (the agents at once of any role, 4 by default), `maxExec` (of those, the measurers, which run code; 2 or `maxAgents` when that is smaller by default, and a set `maxExec` may not exceed `maxAgents`), `maxOpus`, `maxFable`, `maxMeasure` (2, 1 and 3 by default) and `maxAskRounds` (the rounds of asking the adviser for one call, no limit by default) are whole numbers of at least 1, set in the project file or, for one run, in `designs.json`. `model` is `opus` or `sonnet`. A letter is one character and `U` stays with the units. 4. Check `ListAgents` for agents that still run. Check that no other `Workflow` run of this skill is active.

## The call

Run `node <root>/<toolsDir>/merge-args.mjs <designs.json>`: it prints `designs.json` with `rules` merged from `rulesFile` and the project file as `project`. It fails, and prints nothing, when the goal file is missing or a `chapter` is no heading of it: report that and stop. Add `nonce`, a random nonce of the run, to that JSON object: the output of `node -p 'crypto.randomUUID()'`, made fresh for each run. The script refuses to start without it. Call `Workflow` with `scriptPath: <root>/<flowDir>/design-round.js` and `args` = that JSON object (not a string). The script is kept under `<flowDir>` because `Workflow` only loads a path under the working directory. A copy may live in `~/.claude/workflows/design-round.js`; if the two differ, the one under `<flowDir>` is the newer.

## What the script does

`rulesFile` is the project's list of the rules (a JSON file with `common` and `roles`); `rules` in `designs.json` adds what this version needs, and the lists of the two are merged (the project's first, a path once). `rules` (required, after the merge) names the project rules that an agent reads after the rules of its role in `roles/` of this workflow: `common` for every agent, `roles.<role>` for one role. Today the decision agent (`roles.decider`), the writer of a design (`roles.writer`), the reviewer of a design (`roles.reviewer`), the whole reviewer (`roles.wholeReviewer`) and the fixer (`roles.fixer`, optional: its role file has no slot) and the measurer (`roles.measurer`, required unless `skipMeasure`) and the adviser (`roles.adviser`) and the units writer (`roles.unitsWriter`) read them; they fill the slots of the matching file in `roles/`. A project rules list also names the files that the role reads whole (for a reviewer, its criteria and rule files).

Optional keys of `designs.json`: `measureLoopMax` (the upper bound of the measurement loop, in passes of one design and in rounds of one settle; unset: no bound), `reconcilerModel` (`"sonnet"` by default, or `"opus"`), `criteria` (text that replaces the definition of a re-review finding and the score anchors), `environments` (where the measurer runs; unset: the project rules of the measurer say), `skipWrite` (the designs exist: no writers, every design starts at its round 1 review), `skipMeasure` (no measure phases and no handout of the requests that cannot be measured here).

1. Writers write the designs and the measurement requests (parallel; at most 2 Opus agents at once). Unless `skipMeasure`, measurement is a gate that no round passes with a request unanswered: a design that a writer or a fixer edited is measured until a pass answers nothing new, and each answered pass is applied by a fixer (a change of the specification or the approach gets one more review of that design, a change of the test viewpoints alone does not). A request that cannot be measured here (it needs an environment that is not here, or it could not run) is recorded in the results file as "not measured here" and goes to the decision agent as a question; the decision is provisional and listed in `reportAfterwards`.
Right after that, once, a reconciler (Sonnet; `reconcilerModel` may set `"opus"`) reads every design. Each helper, type or name that two or more designs define, or that a design relies on and no design defines, becomes a question of kind `shared` for the decision agent, and the fixers of the designs that the decision names apply it, before the first review.
2. Each design runs its own rounds from the moment it is written (the units table U from the moment U is written): review, fix, measure and decide, without waiting for the others; a round with nothing to review counts. A finding or a decision for another design goes to that design's next fix, and a design with nothing left to do waits for one. The round waits for every design only at four points: the shared items before the first review, the Fable whole review, the units writer, and the end. Round 1 and 2 Sonnet, round 3 Opus, round 4 Sonnet, round 5 Fable, then Sonnet; round 3 and 5 always run. Cap 8 rounds per design, no other limit. An Opus review with 3 or more findings of score 6 or more is followed by an Opus review.
3. A design is reviewed again only for a heavy finding (score 6 or more, kind finding) that the fixer accepted and really fixed (`resolutions`); every finding must be classified (a missing id is asked once more, then it is `unclassified` and a reviewer judges it). A suggestion starts no re-review. A finding names the design that must change and goes to that design's fixer.
4. The units writer (`roles/units-writer.md`) writes the units together with `units.json` (the table that `/impl-round` reads; a unit may carry `branch`, a fork inside its lane). A Haiku agent runs `check-units.mjs` on it; an error goes back to the units writer, at most 3 runs.
5. The decision agent decides every question of writers and fixers, every heavy finding left at the cap, every failure after one retry, every finding with no design to go to, and appends each decision to `<dir>/DECISIONS.md` with `verify-basis.mjs --append`, which checks the citations; a runner appends a decision the agent did not append. It never returns anything to the owner except `impossible` (a feature that is technically impossible at all, with its basis). The adviser (Opus, read only) answers the `asks` of designers.
6. A runner copies `FEEDBACK.md` to `<outDir>/feedback/<letter>.md` at the start of the writing and of every round of a design, and to `feedback/whole.md` before the reconciler and the whole review. Every agent of a design reads that copy, and the reading check covers it; a copy that was not made is listed in `feedbackFailures`.
7. Every writer, fixer and reviewer lists what it read (`reads`) and runs `check-reads.mjs` on it before it starts the task, which checks the quote position and names the lines not read; the agent reads them and runs it again until it passes, then starts the task and returns the output as `readCheck`. The script only records the result. A failed check goes to `readFailures`. A reply whose `readCheck` lacks the token of a passing check goes to `readUnconfirmed` with its reason (`no reading check`, `no token` or `wrong token`). The tool prints that token, from the nonce of the call and the sorted reading list, only when the check passes, and the script computes the same token and compares.

## After the run

- The decision record belongs to one version and is not carried over. Read it after the round. A decision that should last is reported to the owner, who decides where it goes. The person who runs the round changes no rule file on their own.
- Report the result. First `impossible` (the only item the owner has to act on), then `reportAfterwards` (every decision the owner reads afterwards, each with its reasons: provisional, important kind, approval no), which designs settled, `decisions`, `handout` (the requests that the project hands out to the owner), `reconcile` (whether the early comparison of the designs ran, whether it failed, and the shared items it found), `unmeasuredClaims`, `unitsJson` (every error; `warningsByFile` for the warnings), the adviser calls (`advice`), `feedbackFailures`, `readFailures` and `readUnconfirmed`.
- Never start implementation, a commit or a push from this skill.
- Resume after an API error with `resumeFromRunId` and the same script and args, from the working directory of the first call (`cd` there first). A resume from another directory replays nothing and runs every agent again. A full disk truncates the last line of the run's journal: check the free space before the call and before a resume, and cut a truncated last line before the resume.
