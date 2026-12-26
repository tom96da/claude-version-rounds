<!--
Copyright (c) 2026 tom96da
SPDX-License-Identifier: MIT OR Apache-2.0
-->

# The model of each role

Which model each agent call of a round runs on. The scripts set the models; only the ones marked as
input can be chosen.

## Design round

| Role | Model |
| --- | --- |
| `writer`, `fixer` | the `model` of the design in `designs.json`, `opus` or `sonnet` (input) |
| `unitsWriter` | `units.model` of `designs.json` (input) |
| `reconciler` | Sonnet; `reconcilerModel` may name `opus` (input) |
| `reviewer` | Sonnet in round 1; Opus in round 3, and in the round after it when that review had 3 or more heavy findings; Sonnet for a fix that needs a look in another round |
| `wholeReviewer` | Fable, round 5 |
| `decider` | Opus; Fable when the Opus answer is provisional or quotes no basis |
| `adviser` | Opus; Fable when the same asker asks the same question again |
| `measurer` | Sonnet |
| `runner` (commands, copies, records) | Haiku |

## Implementation round

| Role | Model |
| --- | --- |
| `implementer` | the `model` of the unit in `units.json`, `sonnet` or `haiku` (input) |
| `fixer`, `committer`, `diagnoser`, `measurer` | Sonnet; the committer is called for a commit and for what the settle and fixup tools refuse |
| `reviewer` of a unit, a join or a rebase | Sonnet |
| `reviewer` of a PR | Opus, and Opus once more when the first review had 3 or more heavy findings; then Sonnet confirms |
| `reviewer` that audits a unit said to need no change | Opus |
| `wholeReviewer` | Fable; then Sonnet confirms |
| `decider`, on a question | Opus; Fable when the Opus answer is provisional or quotes no basis, unless it needs a Mac |
| `decider`, on a consultation | Opus |
| `adviser` | Opus; Fable when the same asker asks the same question again |
| `integrator` | Sonnet; Opus when Sonnet cannot finish the integration |
| `recovery` | Sonnet; Opus when it is called again for the same unit or stage, and for a second try to save edits. Putting saved edits back, leaving out a part and taking out a red test stay on Sonnet |
| `runner` (commands, git reads, records) | Haiku |

The watch of the usage limits is a runner in both rounds, answered like the others.

## Runners without a model

The whole work of a runner is one command. The mod of the plugin answers it: it runs the command and returns the JSON that the
command printed, so no model request is sent. Where the mod does not run, or cannot answer a step, the runner's Haiku
follows the same prompt. `VERSION_ROUNDS_RUNNER=model` leaves every runner to Haiku.

