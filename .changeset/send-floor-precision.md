---
"@namzu/cli": patch
---

The authorization gate no longer refuses harmless command lines that only mention namzu as a search pattern or a path next to a command substitution or a variable (for example `ls "$(npm config get prefix)/bin" 2>&1 | grep -i namzu`). Lines that could run `namzu send`, `namzu mcp approve` or `namzu acp --desktop` stay refused in every spelling; nothing to change on your side. `namzu schedule say` and a verb behind `--` (`namzu mcp -- approve x`) are now refused in a command line too; `namzu send --help` and `git grep -n "namzu send"` are allowed.
