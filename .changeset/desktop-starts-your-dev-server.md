---
'@namzu/sdk': major
'@namzu/cli': minor
'@namzu/desktop': patch
---

In the desktop app, Namzu can now start a project's development server. It is set up in `.namzu/launch.json`, written by you or by Namzu. The server starts as a background command after you have been asked about its full line like any shell command, and its page opens in Namzu's tab of the Browser pane once the port answers, unless a permission rule denies the browser tool. A server that answers late does not take the place of another site open in that tab: it gets a tab of its own. A port something else holds is named and left alone, and only a server Namzu started is ever stopped. A new worktree gets the file when Git ignores it.

The line that is asked about holds the values of the entry's `env`, not only their names, so they are shown wherever that command is shown and saved with the conversation. Keep secrets out of `env`.

Breaking in `@namzu/sdk`: `.namzu/launch.json` is no longer a protected path, so `isProtectedPath` and `isPersonOnlyProtectedPath` answer `false` for it and a write to it is reviewed like any other file of the project. A host that wants it asked about writes its own rule for that path. `BackgroundJob` also gains `pid`, the process the registry spawned for the command.
