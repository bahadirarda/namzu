---
'@namzu/cli': minor
---

A scheduled task can have no time: `namzu schedule add <name> --when manual`
(or asking for one in a conversation) saves a task that runs only when you run
it. Its job file is written in a new format: an older namzu that shares the
same home says it cannot read that one file and leaves it unchanged.
