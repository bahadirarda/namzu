---
"@namzu/cli": minor
"@namzu/desktop": patch
---

A thread can now ask you a question. When the desktop app shows threads, each one has the
`ask_user_question` tool: the card names the thread and offers to open it, the thread reads
as waiting for you, and it stays open when the conversation's reply ends. Writing to the thread
instead closes the question. The terminal app and other agents are unchanged.

For hosts of the engine: the `namzu/session/question` notification may carry `teammate`
(who asks, with `detached: true`). Answer it as any question; it can arrive while no turn
is running.
