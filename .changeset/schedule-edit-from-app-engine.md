---
"@namzu/cli": minor
---

The desktop engine can change a scheduled task from a form: new methods `namzu/schedule/edit/review`, `namzu/schedule/edit/save` and `namzu/schedule/edit/drop`. Only the fields sent change; the task's own rules, script, check, budget and end date stay. Task details also carry the schedule line and end date, a held change says when it no longer applies, and conversations made by scheduled runs are listed with `scheduled: true`.

`namzu schedule edit` no longer relabels a task's permissions as custom when the edit leaves them as they were.
