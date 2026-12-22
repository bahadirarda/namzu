---
'@namzu/sdk': minor
---

A schedule can be `manual` (`ScheduleManualSpec`): the job runs only when
someone asks for it, and the time engine never finds an occurrence for it. In
the `schedule` tool `when` is now optional on create; leaving it out, or
`"manual"`, makes such a job. A host that switches over `ScheduleSpec` should
handle the new kind in its `default` branch. `parseScheduleSpec` does not read
the word `manual`.
