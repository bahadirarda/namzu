---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

In the desktop app, when the agent notices a task outside what you asked for, it can offer it instead of doing it: a card at the top right of the conversation with one press to start it in a new conversation (in a worktree where the project allows it), do it here, or dismiss it. The current reply is not interrupted and nothing starts by itself. The SDK adds the `task_suggestion` and `task_withdrawn` kinds to `ToolFacts`.
