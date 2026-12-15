---
'@namzu/decision': minor
---

Adds setup recipes: `DECISION_LOCAL_RECIPE`, `SETUP_RECIPES`, `findSetupRecipe` and `decisionLocalMessage` give the prepared first message ("Set it up for me") that asks a conversation to install and start a small local decision model, written per system (winget on Windows, Homebrew or the official app on macOS, the distribution package or the vendor's install script downloaded, shown and run only after a yes on Linux). The message asks before every command and never pipes a remote script into a shell. A recipe also says when its button shows, how to tell from the engine's own read that the model is there, and the one result line. Nothing existing changes.
