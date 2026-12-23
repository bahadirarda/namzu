---
'@namzu/cli': minor
---

In an application that runs a project's threads apart from the reply, you can now write to a finished, paused or interrupted thread and it carries on. What it needs a yes for is asked in the project conversation, and after a restart your message opens the thread again with its last report. A thread that cannot take a message says why: it was stopped or failed, it has not started, it waits for the provider's limit, the project is paused, another thread is changing the same files, or it worked in a worktree that is closed. `namzu/agents/list` rows of threads carry an added `takesMessages`. The terminal is unchanged.
