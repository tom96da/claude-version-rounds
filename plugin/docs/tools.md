# Tools and progress groups

The scripts of a round run no command, so every command runs in an agent: a runner. A runner's whole work is one
command that the script wrote with literal paths, and the JSON that the command prints is its reply. The mod of the plugin
answers a runner without a model (see `models.md`); where it does not run, a Haiku follows the same prompt.

## The tools

All are in `tools/`, take their input as one JSON object on stdin and print one JSON line with `ok` and `errors`, unless the
table says otherwise.

| Tool | Used by | What it does |
| --- | --- | --- |
| `check-units.mjs` | design round, implementation round | checks a units table against the rules of lanes, branches, batches and PRs, and against the designs it names |
| `check-reads.mjs` | every agent that reads | checks that an agent read the files it was told to; a pass prints the token that the agent hands back |
| `merge-args.mjs` | the skills | merges the rules file and the project file into the input of a round |
| `search-record.mjs` | decision agent, adviser, reviewer, fixer, implementer | ranks the entries of the decision record and the measure results by the words of a question; read only |
| `verify-basis.mjs` | decision agent | checks the citations and measurements of a decision against the files, and appends the decision to the record |
| `make-done.mjs` | the skill, when a round is resumed | builds the `done`, `donePrs`, `covered`, `joined`, `madeLines` and `baseOf` of a resume from the journals and the lane branches (see `inputs.md`) |
| `usage-watch.mjs` | the script | watches the usage limits of the session and the week |
| `clean-unit.mjs` | the script | frees disk after a unit or a PR stage: audit worktrees, targets and the regenerable bulk of a lane |
| `unit-commit.mjs` | the script | the commits of the round, by mode (below) |
| `step.mjs` | the script | the small steps that need no judgement, by mode (below) |

### Modes of `unit-commit.mjs`

The commit of a unit carries the trailer `Round-Unit: <id>`, which names it whatever its subject becomes.

| Mode | What it does |
| --- | --- |
| `commit` | makes the commit of a unit from the message and the changed paths of its implementer, with the trailers |
| `batch` | checks that the commits of a batch are one for each unit, in a row, and puts the trailer where it is missing |
| `settle`, `fixup` | put the changes of the worktree, and the new messages of commits, into the commits that they belong to, and fold them |
| `record` | checks that HEAD is one commit on the head before the unit, and adds the trailer |
| `history` | checks the head and the commits of a lane against the record before a unit starts |
| `verify` | checks a line that a recovery wrote again |
| `remap` | reads the new commits of units by their trailers, after a rebase or a fold |
| `point` | moves the branch of a PR to the commits of its units |
| `strip` | takes the trailers out of the PR branches at the end of the round |
| `guard` | takes the snapshot of the branches, worktrees and remote of the repository, and compares it later: no branch in `protectedBranches` or of the run may have moved |

### Modes of `step.mjs`

| Mode | What it does |
| --- | --- |
| `copy`, `append`, `advice` | copy the feedback file, append a notice, append an entry to `ADVICE.md` |
| `worktree` | makes the worktree of a lane or line, unless it exists |
| `head`, `resume`, `tip` | read the head of a worktree, the head and parent of a unit that resumes, the head and what is not committed |
| `ref`, `switch`, `detach` | keep the head of a stage in a reference, put a stage worktree on a branch (when it is clean), detach it |
| `exists` | checks that files exist and are not empty |
| `log` | the commits of each PR branch, for the end report |
| `gather`, `remove` | the evidence for the last cleanup of the lanes, and the removals that follow it |
| `checks`, `wait` | start the whole-repo checks and wait for their line `DONE`, and wait again for a run that has not ended |

## Progress groups

`/workflows` groups the agents of the implementation round by what they do:

| Group | Calls |
| --- | --- |
| Setup | the first worktree and feedback copy of a lane |
| Prepare | `feedback`, `history`, `head` and the baseline check before a unit |
| Implement | the implementer |
| Review, Fix, Check | the reviewers, the fixers and the diagnoser, and the checks |
| Commit | `commit`, `batch`, `settle`, `fixup` |
| Record | `tip`, `record` and `clean` of a unit |
| Integrate | the integrator, `remap`, `point` and the stage of a PR |
| Measure, Decide, Advise, Recover | the agents of those roles |
| Whole review, Cleanup | the end of the round |
