# Rules every agent of the round follows

The runner reads only this file and skips the reading items below; it runs the command that the prompt gives, also when
that command writes git (a tool of the workflow does).

- Read every file of the reading list of the prompt whole first. A rule that holds for one version only is in the section
  "Rules of this version" of the goal file.
- Read the goal file of the round whole. The prompt names it. It states the common goal, the rules of this version and a chapter
  for each design; the prompt names the chapter of your unit's design.
- Read the active entries of the feedback file of the version (the copy that the prompt names). An entry that names your unit or all units applies from the unit
  that you are starting. A later date wins over an earlier entry that conflicts with it. An entry never overrides a fixed rule of
  the round.
- The decisions named in the prompt are FINAL.
- A trailer `Round-Unit: <id>` in a commit message names the unit of the commit for the round. Keep it when you write the
  message again, copy or fold the commit, and do not report it as a finding. The round removes it at its end.
- Then read the rules of your role (`roles/<role>.md` of this workflow) and the project rules named in the prompt.
- Run no git write command, not even `git rm --cached`, except the roles whose rules say that they may (the implementer of a batch, with the commit command that its prompt shows and nothing else; the committer, the
  integrator and the recovery agent).
- Call no agent.
- Verify every claim about existing code by reading it, and give the file and line. Say "unknown" when you did not find it.

## Running commands

- In a worktree `git status` may fail. Use `git diff --ignore-submodules` and explicit paths, or the form that the project rules
  give.
- Run a script with `bash <script>`. A formatter or `sed -i` that rewrites the file loses its execute bit.
- Never wait for a job with `pgrep -f <name>` or `pkill -f <name>` in a loop: the command line of the loop contains the name and the
  loop never ends.
- Start a background job so that it writes a line `DONE` at its end, and wait with `until grep -q '^DONE' <log>; do sleep 20; done`.
  A `( ... &)` inside a background call ends at once and its notification means nothing.
- A wait loop is `while true; do ...; case ... in <done>) break;; esac; sleep 60; done`. An `until <condition list>` stops as soon
  as the list exits 0, and a `case` without a match exits 0. Match the status of the run itself, never a substring that a job of
  it can also print.
