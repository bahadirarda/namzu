---
'@namzu/cli': patch
'@namzu/desktop': patch
---

The Browser pane can show a development server's log under the page, from its page options menu: the server's name and address, its output in colour with errors and warnings tinted, its last 1,000 lines, followed to the end until you scroll up, and kept after the server ends. The area can be resized, and whether it is shown and how high are remembered. Servers are now started with `FORCE_COLOR=1` so that the log has colours; an entry that sets `FORCE_COLOR` or `NO_COLOR` in its `env` keeps its own choice.
