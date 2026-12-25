---
'@namzu/cli': major
---

**What breaks:** a scheduled run that waits for an approval nobody gives now declines that step after 2 hours without activity in the run, not 7 days, and goes on to finish without it. This also applies to tasks you already have and to runs already waiting when you upgrade. For a task with a later time due (not a watch, a one-time or a manual task), that time also ends the wait: the older ask is declined and the new run starts. Nothing is ever approved by waiting. A run stopped for a sign-in or another handoff that nobody answers is stopped.

**To keep a longer wait:** run `namzu schedule edit <task> --approval-ttl 7d`. A time set this way is waited in full, and a later due time does not end it. A stored wait of 7 days follows the new default, also if you typed it yourself, so set it again.

A waiting run can now be answered from a host such as Namzu Desktop, through the new `namzu/schedule/ask` and `namzu/schedule/answer` methods. The scheduler carries the same run on under the task's own rules and model. A scheduler left running from an older version cannot take such an answer; restart it. `namzu schedule` in a terminal still resumes a waiting run as before. Outside its scheduled card or its terminal resume, a waiting scheduled run can no longer be retried or abandoned as an ordinary paused reply.
