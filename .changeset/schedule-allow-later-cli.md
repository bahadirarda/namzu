---
'@namzu/cli': minor
---

Approving a scheduled run that waits can now also allow the same thing in later
runs of that task. The terminal asks after the approval (the default keeps it to
this run); the rules it would save are listed first. A rule is exact (one
command, one file, one web host, one connector tool), never gets past a deny or
the safety floor, and is not offered for browser or screen use. `namzu schedule
disallow <job> [<number>]` and `/schedule disallow` list the rules and take one
back, and `schedule show` lists them.

A relative file path in a job's own permission rules is now read from the job's
folder in every process, not only in the run.
