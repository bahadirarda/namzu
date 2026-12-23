---
"@namzu/cli": minor
---

A tool server can now be turned off without being removed. The switch belongs to where the server is defined (your own settings, one of your profiles, your private servers for one folder, one project's settings, one project's `.mcp.json`, or one plugin installation), so turning `files` off in one project leaves every other `files` alone. A server in your own settings is one definition for every project, and so is its switch. A turned-off server is not started by the terminal, `exec`, the app or a scheduled watch, and nothing about its configuration changes. An open conversation picks the change up at its next message, once it has no background work.

The switches are kept in a new file, `mcp-switches.json` in the Namzu home; your settings files are not rewritten. An older Namzu that shares the home does not read that file and still starts the server. If the file exists and cannot be read, none of the servers you can turn off starts until you fix or delete it; servers your organization manages, and ones given at launch, still start.

`namzu mcp servers`, `list`, `get` and `/mcp` say which servers are turned off and where to turn them on; `test` and `login` still work on one by name, and `test` now also works on an approved server of a plugin. The engine adds `namzu/mcp/set-enabled` for the app.

Saving a server from the app refuses an address whose query names a key or a token (`?api_key=`, `?token=`, `?access_token=`, `?client_secret=`), and the app never shows such a value again: give it as a header that reads an environment variable instead. `namzu mcp add` and a server already in your file are unchanged.

`LoadedConfig`, what `loadConfigWithProvenance` returns, is now exported. It has a new optional field, `toolServers`: every configured tool server, the switched-off ones included.
