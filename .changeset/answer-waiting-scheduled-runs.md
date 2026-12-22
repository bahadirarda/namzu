---
'@namzu/cli': major
---

A scheduled run that waits for an approval nobody gives now declines that step after 2 hours without activity in the run (before: 7 days) and goes on to finish without it. For a task that also has a later time due, that time now ends the wait: the older ask is declined and the new run starts, so later times are no longer lost. Nothing is ever approved by waiting. A run stopped for a sign-in or another handoff that nobody answers is stopped instead.

This changes a default. A stored task that carries the old default of 7 days follows the new one. To keep a longer wait, set it on purpose: `namzu schedule edit <task> --approval-ttl 7d`. A time set that way is waited in full, and a later due time does not end it.

A waiting run can now be answered from a host such as Namzu Desktop, through the new `namzu/schedule/ask` and `namzu/schedule/answer` methods. The scheduler carries the same run on under the task's own rules and model. A scheduler left running from an older version cannot take such an answer; restart it. `namzu schedule` in a terminal still resumes a waiting run as before. Outside its scheduled card or its terminal resume, a waiting scheduled run can no longer be retried or abandoned as an ordinary paused reply.
