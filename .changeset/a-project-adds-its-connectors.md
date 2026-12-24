---
'@namzu/cli': major
'@namzu/desktop': patch
---

**What breaks:** in a folder whose project declares tool servers, your own tool servers now start too. Before, the project's list could hide them. Servers from your config file, the project's `.mcp.json`, its settings files and its local files are joined by name, and where two use one name the project's entry is used. A `.mcp.json` server with the name of one of yours is listed and asked about like any other; yours is used until you approve it.

**To keep the old way:** for one run, pass `--strict-mcp-config` with `--mcp-config <file>` to use only the servers in that file. For a folder, declare the list in a profile and select that profile: a profile's `mcpServers` still replaces the whole list, as do `--settings` and the organization-managed file. You can also turn one of your servers off, which applies in every project.

**If you go back to the version before** (terminal and SDK: cli 70.2.2, sdk 89.1.0). Your conversations still open.

- First set `updates.auto: false` in `config.yaml`, or the old version installs the newest one again.
- Hooks and tool servers you turned off, or never approved, can run again, in the desktop app too. Take them out of their files first.
- If you edited a message, do not restore files in that conversation: `/rewind` can also undo earlier, unrelated changes.
- Finish or abandon paused replies first. The permission and tool list they started with are not carried over.
- For `namzu exec --strict-config`, remove `keepAwake` and `computerUseModels`. Remove any `fastModel` or `reasoningModel` you typed under `computerUse`, or Namzu will not start.
- A `manual` scheduled task cannot be read until you update again. A Claude Code or Codex sign-in comes before your Namzu one again, so the account can change.
