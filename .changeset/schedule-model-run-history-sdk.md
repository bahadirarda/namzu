---
'@namzu/sdk': minor
---

The `schedule` tool has two more actions: `run` starts a job once now after the
person agrees, and `history` reports how its past runs went. A host offers them
with the new optional `ScheduleToolHost` members `confirmRun` and `runNow`, and
`history` (with `ScheduleRunSummary`); a host without them refuses the action
with a plain reason.
