---
'@namzu/cli': minor
'@namzu/desktop': patch
---

In the Desktop app, a changed setting now reaches an open conversation at your next message, not
only new conversations: permission rules, sandbox, web and browser, memory, skills, hooks, tool
servers, reply style and the rest of what a conversation is built from. A reply that is running
keeps what it has, except that a permission you take away stops at its next step. While something
in the conversation is still working in the background (a command, a monitor, a workflow or a
thread), the change waits for it to end. The terminal app is unchanged.
