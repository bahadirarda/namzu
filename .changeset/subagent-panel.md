---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The desktop host answers a new `namzu/agents/send` method, which writes a message to a running subagent of an open conversation, and the `namzu/agents/list` and `namzu/agents/read` answers carry more fields (title, model, tokens, tool calls, start and end times, the agent's task, and whether it was stopped or saved). Nothing is removed or changed for an existing caller; an application that does not use the new method and fields needs no change. Desktop shows a subagent as a row, a working chip and a right panel with a message box.
