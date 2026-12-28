---
'@namzu/cli': minor
'@namzu/desktop': patch
---

When a development server's port is taken, Namzu starts it on a free one, gives it `PORT`, rewrites a `--port` or `-p` argument to match and says so, so two conversations on one project each get a working page. An entry with `"autoPort": false` is not moved. Neither is one the new port might not reach: its port written in an argument, an `env` value or a package script other than after `--port` or `-p`, a script that only runs another one, or a package manager given an option before the script. Set `"autoPort": true` where such a server does read `PORT`. For an entry that is not moved, Namzu names who holds the port and leaves that process alone.
