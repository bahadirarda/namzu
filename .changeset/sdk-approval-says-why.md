---
"@namzu/sdk": minor
---

A call the review phase asks about now carries `authorization.askReason` on its `ToolCallSummary`: one short sentence saying why (a command built from another command's output, a program that cannot be read, `sudo`, a download piped into a shell, a hook that asked, a `cd` or a `workdir` joined to `git`, a pipe whose parts cannot be checked one by one). It is absent when no cause is known. Nothing changes for a host that ignores it; a host that draws an approval prompt can show it under the command, and shows nothing when it is absent.
