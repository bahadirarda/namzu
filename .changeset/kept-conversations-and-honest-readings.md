---
'@namzu/cli': patch
---

Fixes to conversations, threads, usage limits, search and `/diff`:

- A conversation cannot be deleted while a `!` command or a background job started in it is still running, including a job left running by the desktop app.
- A thread that worked in a copy of its own and was started in another conversation is no longer begun again from its brief when resumed. It says why, and `/overview restart` starts it over.
- A paused reply now waits for `/mcp` changes to be applied before it goes on, and one that moves to a new conversation with its plan no longer writes over it.
- `/usage` no longer shows the limits of an account you have just switched away from or replaced, and keeps saying why a later reading failed.
- `/resume` search finds words in very long lines again, reads saved bodies only up to 8 MB, and counts a conversation it could not read as partly searched.
- `/mcp login all` in a conversation limited to the servers named at start is no longer stopped by a saved server called `all`.
- `/diff` no longer calls a removed last line break a change of line endings.
