---
'@namzu/cli': major
'@namzu/desktop': patch
---

**What breaks:** in a folder whose project declares tool servers, your own tool servers now start too. Before, the project's list could hide them. Servers from your config file, the project's `.mcp.json`, its settings files and its local files are joined by name, and where two use one name the project's entry is used. A `.mcp.json` server with the name of one of yours is listed and asked about like any other; yours is used until you approve it.

**To keep the old way:** for one run, pass `--strict-mcp-config` with `--mcp-config <file>` to use only the servers in that file. For a folder, declare the list in a profile and select that profile: a profile's `mcpServers` still replaces the whole list, as do `--settings` and the organization-managed file. You can also turn one of your servers off, which applies in every project.
