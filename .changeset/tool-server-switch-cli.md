---
"@namzu/cli": minor
---

A tool server can now be turned off without being removed. The switch belongs to where the server is defined (your own settings, one project's settings, one project's `.mcp.json`, or one plugin), so turning `files` off in one project leaves every other `files` alone. A turned-off server is not started by the terminal, `exec`, the app or a scheduled watch, and nothing about its configuration changes. An open conversation picks the change up at its next message, once it has no background work.

The switches are kept in a new file, `mcp-switches.json` in the Namzu home; your settings files are not rewritten. An older Namzu that shares the home does not read that file and still starts the server. If the file exists and cannot be read, no tool server starts until you fix or delete it.

`namzu mcp servers`, `list` and `get` say which servers are turned off; `test` and `login` still work on one by name. The engine adds `namzu/mcp/set-enabled` for the app.
