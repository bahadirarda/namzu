---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Delegated agents that were still working when Namzu closed or crashed no longer look as if they were still working. Opening the conversation again says how many did not finish, the assistant is told with your next message, or as you go on with an unfinished reply (in the desktop app only the assistant is told, not you), and asking to go on continues them with what they had done; nothing starts by itself and a command that was running is not run again. An agent with a role of its own, or in its own checkout, cannot be continued and is named as such. The engine's `restoreChild` takes a new `closeUnfinished` option for this. What is noticed in one conversation is never told to another one you switch to.

An agent cut by a crash is recognised when the conversation is reopened at once, without waiting for its hold on the saved conversation to run out. Asked about saved agents, the assistant is given how the newest work of each went, not its first assignment's answer.
