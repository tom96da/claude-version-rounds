# The round view

`/version-rounds:view` shows the progress of an implementation round while it runs: the units done, the state of each lane in the loop of
a unit (implement, commit, review, fix, checks, record), the lanes that wait and what they wait for, the decisions and
recoveries under way, and the pull requests.

## Start it

Run it in the directory of the round while a workflow of the plugin runs:

```
/version-rounds:view
```

It finds the round of this directory that goes on, an implementation round or a design round, and reads its table from the place
its first agents were told. When none goes on it says so. `/version-rounds:view wf_<id>` opens a run that has ended. To name the
table, give the input object that the skill wrote: `/version-rounds:view <outDir>/impl-args.json` (or `designs.json`); the newest
journal of the same kind is read, and a second argument names another journal. `/version-rounds:view demo` runs a made-up round,
with a units table when one is given.

`/version-rounds:view auto on` opens the view by itself when a round of the plugin starts; `auto off` ends that. The setting stays
across sessions, and the command works without a file whichever it is.

A round is found by the copy of its script that the engine keeps beside its journal, so a workflow that was started from a script
file (`scriptPath`) is not found. The skills of the plugin start a round by its name, which keeps the copy. The view opens after the
first agents have their records, a little after the round starts.

## Commands

| Command | Effect |
| --- | --- |
| `/version-rounds:view auto on\|off` | opens the view when a round starts, or not |
| `/version-rounds:view off` | closes the view |
| `/version-rounds:view screen [flow\|pr\|lane]` | the next screen, or the one named |
| `/version-rounds:view compact`, `/version-rounds:view compact off` | only the first line above the prompt, or the whole view |
| `/version-rounds:view height <rows>\|full` | the height; with no height the band takes 36 rows and the pane the screen |
| `/version-rounds:view place band\|pane` | above the prompt (the default), or in a pane |
| `/version-rounds:view shape square\|full` | the shape of the diagram in a pane |
| `/version-rounds:view anim on\|off` | the animation |

The buttons at the right of the first line are `view` (`v`), `compact` (`c`), `anim` (`a`) and `close` (`x`), on every screen. Their
keys work while the band or the pane has the keyboard (`ctrl+x tab`).

## Screens

The button `view`, or `/version-rounds:view screen flow|pr|lane`, changes the screen. A design round has two: `flow` and `designs`.

| Screen | What it shows |
| --- | --- |
| `flow` | the loop of the stages of a unit, with the lanes moving through it |
| `pr` | a table or a box for each PR: the bar of its units, the stages it has passed, its units and what it waits for |
| `lane` | a row for each lane and a column for each step of the links; every link is drawn, and those of the selected unit in colour |

When the round splits, moves or defers a unit, it writes the plan that it goes on with to `units.run.json` beside the table. The view
reads it again, so the parts of a split unit (`A-10-1`, `A-10-2`) are units of their own on every screen.

A lane that waits for a place in the lane queue stands to the right of the units that start first: at most `maxLanes` lanes (4 when
the table does not say; `impl-args.json` and `units.json` may set it) start at once, and each next one starts after the first of them to end,
in the order that the round starts them. The order is an estimate, with one column for the step of a unit. A unit that comes `after` another stands
to its right.

A fork line (`<lane>+<branch>`) stands to the right of the unit before the fork in its lane, with a link from it, since the round starts the line there.

On the lane screen `prev` (`k`) and `next` (`j`) stand on the row under the PRs and select a unit: the line under the graph says
what it needs and what it unblocks. Where the graph is wider than the view, `◀` (`h`) and `▶` (`l`) stand at the sides of its frame,
on the side that has columns out of the view.

The `pr` screen takes more rows as the view has them: one row for each PR, a second one with its units, a blank one, or a box.

## Runners and the permission modes

The mod runs the command of a runner itself, with no model request. In auto mode the call is let through when it is the command of the
runner's own prompt, as it is; any other call goes to the classifier. A call that is refused is left to the model of the runner, which
asks again.

## Where it is drawn

- The band above the prompt is as wide as the terminal. In the fullscreen layout it takes half of the terminal's rows at most.
- A pane docks beside the transcript in the fullscreen layout, unless it is the full screen. In the default layout it stands
  above the prompt with the rows asked for.

## Limits

- The journal holds only when an agent starts and ends, with no times. The time beside a lane is the time since the view first
  saw it in its state.
- The journal is a file of Claude Code, so its form may change with a release of Claude Code.
- It needs a Claude Code version that runs mods.

## A design round

The `flow` screen has a box for each stage: WRITE, MEASURE, REVIEW and FIX hold the designs (a letter and what its latest call says: the
model, the pass of the measurement, the round of the review), and RECONCILE, UNITS and WHOLE REVIEW stand for all the designs
together. The `designs` screen has a row for each design with a mark in each stage. DECIDE shows the decisions and the advice under way.
