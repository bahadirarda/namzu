---
'@namzu/cli': patch
---

On WSL with Claude Code signed in on both Windows and Linux, Namzu now uses the Claude session that is valid now instead of the first one found, and falls back to the other session when a request with the chosen one is refused. `namzu doctor` shows which session was chosen and why.
