---
"@namzu/cli": patch
"@namzu/desktop": patch
---

The open checklist keeps the latest finished step above the active one and its overflow row says how many hidden steps are done (`… +3 done`), so a list of seven no longer looks as if the first steps were skipped. A compaction (manual, idle or automatic) carries the checklist with its statuses. Under hypermode the model is told that a one-scope task also gets a workflow (two agents at least, one an independent check), and workflow agents asked for JSON are told to end with the JSON alone. Under hypermode the first edit of a turn that has no workflow is followed by one short reminder to start one (never blocking), and `wait_for_task` on a workflow run id says the result arrives as a new turn.
