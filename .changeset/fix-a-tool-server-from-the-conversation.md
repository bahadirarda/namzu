---
"@namzu/cli": minor
---

Tool servers can be fixed without leaving the conversation: `/mcp reconnect`, `/mcp enable` and `/mcp disable` take a server's name or `all`, and `/mcp login` signs in to one that asks for it, or to each in turn with `all`. `/mcp` and the plugin screen now list plugins' remote servers, the plugin screen can reconnect, sign in and turn a server on or off, and `namzu mcp enable` and `namzu mcp disable` do the same switch from a shell (`enable` is refused inside a running session). No reply starts while a server is being turned on or off, a reconnect after you edit a local server's command starts it once, a plugin you turned on for this conversation alone can be acted on, and signing in to a server named on the command line is not refused because a saved server of the same name is off.
