---
'@namzu/sdk': minor
'@namzu/cli': patch
---

`tool_progress` can now say that a shell command's process has ended (`ended: { failed }`, also accepted by `ToolContext.report`). It is live only and needs no session log write, so the terminal shows the command as over at once, even while a slow disk is still recording its result. `tool_completed` follows as before. A host that counts progress reports will see one more per finished command.
