---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

In a project conversation, every thread your request started now shows under it as a card with its name, where it stands and what it is doing; click it to open the thread.

`@namzu/sdk` adds a `thread` member to `ToolFacts` (`name`, `title`), sent over ACP and admitted by `admitToolFacts`. Code that switches over every `ToolFacts` kind needs a case for it. The CLI's `start_thread` reports that fact, and `namzu/agents/list` rows of threads carry an added `threadName`.
