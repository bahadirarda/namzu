---
"@namzu/cli": minor
---

`/memory` now opens with two switches (use saved memory, generate memory from conversations) and then your instruction and memory files, which open in `VISUAL` or `EDITOR` and are created if missing. The stored memories follow, and the rows that delete them moved from the top of the list to the bottom. With nothing stored, `/memory` opens this screen instead of printing the report; `/memory show` still prints it. A switch changed here or with `/config` applies from the next conversation that starts, without restarting; the one you are in keeps what it started with.
