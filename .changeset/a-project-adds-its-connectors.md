---
'@namzu/cli': major
'@namzu/desktop': patch
---

A project's tool servers are now added to your own instead of replacing them. Servers from your config file, the project's `.mcp.json`, its settings files and its local files are joined by name; where two use one name, the project's entry is used. A `.mcp.json` server with the same name as one of yours is now listed and asked about like any other; yours is used until you approve it. Before, a project that declared any tool server (or shipped an approved `.mcp.json`) could hide yours in that folder.

This changes what starts in such a folder: your own servers start there too. To keep the old behaviour for one run, pass `--strict-mcp-config` with `--mcp-config <file>` to use only the servers in that file. To keep it for a folder, declare the list in a profile and select that profile: a profile's `mcpServers` still replaces the whole list, as do `--settings` and the organization-managed file. You can also turn one of your servers off, which applies in every project.
