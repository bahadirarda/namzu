---
"@namzu/cli": minor
---

Desktop sessions now offer the `workflow` tool. An app that says `namzu/workflows` at `initialize` gets it on the same terms as the terminal (hypermode on, or the word `workflow` or `hypermode` in the message, and `workflow.enabled` not `false`); the hypermode reminder then reads its with-tool text instead of "the workflow tool is not available". The review of a start is sent with the call (`workflow`: name, purpose, steps, limits, the script, and what a continued run reuses), its agents ask through the conversation, and a run left going by a closed app is marked stopped and told to the model once with the next message. New methods `namzu/workflows/list`, `namzu/workflows/stop` and `namzu/workflows/skip` (the optional group `workflows`). The `workflow` tool's result now has a view naming the run, hidden from the terminal's rows. Nothing to do: an app or an editor that does not name the capability is served as before.
