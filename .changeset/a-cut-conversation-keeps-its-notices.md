---
'@namzu/sdk': minor
'@namzu/cli': patch
---

The kernel now records where the conversation lost content, and `historyContentShed` sees all of it: besides summaries and cleared results, a shortened reply, a picture taken out, a rich tool result cut to a preview, and messages a context reducer dropped with nothing in their place. A message carries the new optional field `contentShed`; an older version ignores it.

A `ReminderSource` may now have a `restate` function. When a compaction cuts the conversation after the reminders were read, the kernel calls it and the request being built carries what it returns, instead of waiting for the next one. The CLI uses it, so the permission mode, plan mode, the environment, memory and skills are in the first request after a cut.
