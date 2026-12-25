---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A project thread that carries on keeps its conversation. After Namzu restarts, writing to a finished or cut-off thread, or resuming it, continues the same conversation with what it had read, run and been told; before, a new conversation began that knew only the task and the last report.

A thread saved before its conversation was recorded is matched to it when only one can be meant. While a Namzu that was killed still holds a conversation, which lasts a few minutes, nothing is sent and you are asked to try again. In the terminal, `/overview resume`, `restart`, `pause` and `stop` now work on saved threads right after a restart. A thread continued in a new conversation is listed once.

When the conversation cannot be continued (the thread worked in its own copy of the folder, or its saved log does not read), a new conversation starts with the task, the last report and your words, and the thread says it started afresh. A finished thread with its own copy now takes a message and starts again in a new copy instead of refusing it. Stopped and failed threads take nothing, as before.

A thread another run of Namzu is working on is left alone: resume, restart, pause, stop and messages say so and change nothing. Threads that waited for a provider limit keep waiting after a restart instead of starting when the first control opens them. In Desktop, Resume now shows why a thread cannot carry on yet.

SDK: `RestoreChildOptions` has a new optional `interrupted` flag for a host that cut a child's turn itself or lost the process running it: a cancelled turn is then not read as a stop, and a turn that never ended is closed as abandoned with its messages kept. Without the flag restore behaves as before.
