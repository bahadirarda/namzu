---
"@namzu/cli": major
"@namzu/desktop": patch
---

A hook or a tool server that a folder's own files add or change no longer runs until you approve it. This covers the `hooks` and `mcpServers` of `namzu.config.json`, `.namzu/settings.json` and the local settings files, and the hooks of the folder's skill and agent files.

- **What you already have keeps running.** In a folder that is already trusted, entries in files unchanged since your first start of this version are taken as approved. A file changed after that is asked about, including entries in it that stayed the same if the folder had not been opened yet.
- **Trusting a new folder** approves what the screen lists. Anything beyond what it shows is asked about one at a time.
- **In a trusted folder** the terminal asks before the session starts (`y` run it, `n` not now, `x` turn it off). A running conversation asks with a question card, and Desktop's Hooks settings have Approve, Turn off and Turn on.
- **`namzu hooks approve [id...]`** and **`namzu hooks off <id>`** do the same from a shell; `namzu hooks` shows each id.
- **Unattended runs** (`exec`, scheduled runs) skip an unapproved entry and say so. Approve it once with `namzu hooks approve`, or `namzu hooks approve --yes` in a setup script.
- An approval covers the declaration as listed, not the contents of a script it calls.

Hooks in your own config, the managed file and plugins are unchanged, and so is the approval of `.mcp.json` servers. An older Namzu sharing the same home keeps the new records and ignores them.

One approval covers one command: a different command under the same server name is asked about. A card shown in a running conversation starts on "Not now" and ignores approving keys for a moment, and a number key only moves to its row. Project skills found during a conversation and changed skill or agent files are asked about too. Desktop's trust dialog lists the tool servers a folder can start.
