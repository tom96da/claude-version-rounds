---
name: view
description: Shows the live progress of an implementation round. A mod of this plugin answers the command; it is not for the model to call.
argument-hint: "<impl-args.json> [journal.jsonl] | demo | off"
disable-model-invocation: true
---

The mod of this plugin answers `/version-rounds:view` and draws the view, so this text is read only where the mod did not run.

Tell the user that the view needs a Claude Code version that runs mods, and that mods are not turned off. Do nothing else.
