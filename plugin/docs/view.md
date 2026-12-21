# The round view

`/version-rounds:view` shows the progress of an implementation round while it runs: the units done, the state of each lane in the loop of
a unit (implement, commit, review, fix, checks, record), the lanes that wait and what they wait for, the decisions and
recoveries under way, and the pull requests.

## Start it

Run it in the directory of the round, with the input object that the skill wrote for the workflow:

```
/version-rounds:view <outDir>/impl-args.json
```

It reads the newest workflow journal of the directory. A second argument names another journal. `/version-rounds:view demo` runs a made-up
round, with a units table when one is given.

## Commands

| Command | Effect |
| --- | --- |
| `/version-rounds:view off` | closes the view |
| `/version-rounds:view compact`, `/version-rounds:view compact off` | only the first line above the prompt, or the whole view |
| `/version-rounds:view height <rows>\|full` | the height; with no height the band takes 36 rows and the pane the screen |
| `/version-rounds:view place band\|pane` | above the prompt (the default), or in a pane |
| `/version-rounds:view shape square\|full` | the shape of the diagram in a pane |
| `/version-rounds:view anim on\|off` | the animation |

The buttons at the right of the first line are `compact` (`c`), `anim` (`a`) and `close` (`x`). Their keys work while the band
or the pane has the keyboard (`ctrl+x tab`).

## Screens

The button `view` (`v`), or `/version-rounds:view screen flow|pr|lane`, changes the screen.

| Screen | What it shows |
| --- | --- |
| `flow` | the loop of the stages of a unit, with the lanes moving through it |
| `pr` | a box for each PR: the bar of its units, the stage it is at, its units and what it waits for |
| `lane` | a row for each lane and a column for each step of the links, with the links of the selected unit in colour |

On the lane screen `prev` (`k`) and `next` (`j`) select a unit: the line under the graph says what it needs and what it
unblocks. On the lane screen `<` (`h`) and `>` (`l`) move the graph where it is wider than the view.

## Where it is drawn

- The band above the prompt is as wide as the terminal. In the fullscreen layout it takes half of the terminal's rows at most.
- A pane docks beside the transcript in the fullscreen layout, unless it is the full screen. In the default layout it stands
  above the prompt with the rows asked for.

## Limits

- The journal holds only when an agent starts and ends, with no times. The time beside a lane is the time since the view first
  saw it in its state.
- The journal is a file of Claude Code, so its form may change with a release of Claude Code.
- It needs a Claude Code version that runs mods.
