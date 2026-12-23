---
"@namzu/cli": major
"@namzu/desktop": patch
---

**What breaks:** a hook or a tool server that a folder's own files add or change no longer runs until you approve it. This also holds for unattended runs (`exec`, scheduled runs): they skip it and say so.

**What to do:** approve it once, when the terminal or Desktop asks, or with `namzu hooks approve [id...]` (`namzu hooks approve --yes` in a setup script). `namzu hooks off <id>` turns one off, and `namzu hooks` shows each id.

This covers the `hooks` and `mcpServers` of `namzu.config.json`, `.namzu/settings.json` and the local settings files, and the hooks of the folder's skill and agent files.

- **What you already have keeps running.** In a folder that is already trusted, entries in files unchanged since your first start of this version are taken as approved. A file changed after that is asked about, including entries in it that stayed the same if the folder had not been opened yet.
- **Trusting a new folder** approves what the screen lists. Anything beyond what it shows is asked about one at a time. Desktop's trust dialog lists the tool servers a folder can start.
- **In a trusted folder** the terminal asks before the session starts (`y` run it, `n` not now, `x` turn it off). A running conversation asks with a question card, which starts on "Not now", ignores approving keys for a moment, and lets a number key only move to its row. Desktop's Hooks settings have Approve, Turn off and Turn on.
- **An approval covers the declaration as listed**, not the contents of a script it calls. A different command under the same server name is asked about, and a server that a profile and the default configuration declare differently is approved once for each. Project skills found during a conversation and changed skill or agent files are asked about too.

Hooks in your own config, the managed file and plugins are unchanged, and so is the approval of `.mcp.json` servers. An older Namzu sharing the same home ignores the new approval records, so it still runs such entries without asking.
