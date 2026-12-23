---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A project thread that carries on keeps its conversation. After Namzu restarts, writing to a finished or cut-off thread, or resuming it, continues the same conversation with what it had read, run and been told; before, a new conversation began that knew only the task and the last report.

When that cannot be done (the thread worked in its own copy of the folder, its saved log does not read, or a Namzu that was killed still holds it for a few minutes), a new conversation starts with the task, the last report and your words, and the thread says it started afresh. A finished thread with its own copy now takes a message and starts again in a new copy instead of refusing it. Stopped and failed threads take nothing, as before.

SDK: `RestoreChildOptions` has a new optional `interrupted` flag for a host that cut a child's turn itself or lost the process running it: a cancelled turn is then not read as a stop, and a turn that never ended is closed as abandoned with its messages kept. Without the flag restore behaves as before.
