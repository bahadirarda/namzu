---
'@namzu/cli': patch
---

`namzu exec --browser` (and `exec --json --browser`) lists the browser tools in the first model request instead of behind `search_tools`, which saves one model round trip per run.
