---
'@namzu/cli': minor
---

Adds the `namzu/usage/report` method to the desktop host: spend over the last 7, 30, 90 or 365 days by day and by model, conversation or project, read from the same record as `namzu cost`. A price that is not known is `null` and is never reported as zero. Nothing changes for existing callers; an older app does not call it.
