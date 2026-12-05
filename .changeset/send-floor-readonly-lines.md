---
'@namzu/cli': patch
'@namzu/desktop': patch
---

A command such as `npm list -g @namzu/cli --depth=0` is no longer stopped as "its program or subcommand is selected at runtime". Lines that only list, show, install or update the CLI's package run as before; a line that can run `namzu send` is still refused.
