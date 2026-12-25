---
'@namzu/cli': minor
---

Look at, edit and follow scheduled tasks without leaving the conversation.

- `/schedule show <job>` and `/schedule history <job>` print what `namzu schedule show` and `history` do, with the command that opens each run.
- `/schedule edit <job> --when "every 2h"` (and the other `schedule edit` flags) shows the change on the same review screen a new task uses, and saves only what you accept. `--pending` holds a change until the run in progress ends; `/schedule pending show|apply|drop <job>` deals with it.
- `/schedule confirm` now pins a watched tool server as it is now, so a watch held because its server changed can be put right there.
- Tab completes job names after `/schedule` commands.
