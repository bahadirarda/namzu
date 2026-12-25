---
'@namzu/sdk': major
---

**What breaks:** the exported `ScheduleSpec` union has a new member, `manual`
(`ScheduleManualSpec`), so a host that switches over every kind needs a case for
it. And the `schedule` tool no longer refuses a create without `when`: leaving it
out, or `"manual"`, asks your host for a job that runs only when someone asks for
it. A host that wants every job to have a time refuses a draft whose `when` is
`"manual"` in `ScheduleToolHost.preview`.

The time engine never finds an occurrence for a manual job. `parseScheduleSpec`
does not read the word `manual`.
