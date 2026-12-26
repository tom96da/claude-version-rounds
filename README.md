# version-rounds

A [Claude Code](https://claude.com/claude-code) plugin that designs and builds one version of a
project in rounds of agents, run by the Workflow tool.

- **Design round** (`/version-rounds:design <version>`): writes the designs of the version, measures
  their claims, reviews them with several models, lets a decision agent settle every open
  question, and writes the table of units for the implementation round.
- **Implementation round** (`/version-rounds:implement <version>`): builds the units in parallel
  lanes with a review for each commit, chains the pull request branches with whole-repository
  checks, and reviews each pull request and the whole version. It pushes nothing.
- **Round view** (`/version-rounds:view`): a live state diagram of an implementation round, above the prompt or in a pane
  ([how to use it](plugin/docs/view.md)). It only reads the run's journal.
- **Tools** ([what each does](plugin/docs/tools.md)): the commands of a round run in runners, which a mod of the plugin answers
  without a model; it needs a Claude Code version that runs mods.

## Install

Add the marketplace and install the plugin from a terminal:

```
claude plugin marketplace add tom96da/claude-plugins
claude plugin install version-rounds@tom96da
```

Then run `/reload-plugins` in a running session, or start a new one.

Update with `claude plugin marketplace update tom96da` and `claude plugin update version-rounds`.
Remove with `claude plugin uninstall version-rounds`.

## License

MIT OR Apache-2.0
