# Rules every agent of the round follows

- Read every file of the reading list of the prompt whole first. A rule that holds for one version only is in the plan.
- Read the plan of the round whole. The prompt names it. It says what each feature must do and how it is to be realized,
  states the decisions and the rules that hold for this version, and has a chapter for each design; the prompt names yours.
- Read the active entries of the feedback file of the version (the copy that the prompt names). An entry that names your design
  or all designs applies from the round that you are in. A later date wins over an earlier entry that conflicts with it. An
  entry never overrides a fixed rule of the round.
- The decisions named in the prompt are FINAL.
- Then read the rules of your role (`roles/<role>.md` of this workflow) and the project rules named in the prompt.
- Run no git write command, not even `git rm --cached`.
- Call no agent.
- Verify every claim about existing code by reading it, and give the file and line. Say "unknown" when you did not find it.
