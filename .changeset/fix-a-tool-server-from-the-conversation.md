---
"@namzu/cli": minor
---

Tool servers can be fixed without leaving the conversation: `/mcp reconnect`, `/mcp enable` and `/mcp disable` take a server's name or `all`, and `/mcp login` signs in to one that asks for it. `/mcp` and the plugin screen now list plugins' remote servers, the plugin screen can reconnect, sign in and turn a server on or off, and `namzu mcp enable` and `namzu mcp disable` do the same switch from a shell (`enable` is refused inside a running session).
