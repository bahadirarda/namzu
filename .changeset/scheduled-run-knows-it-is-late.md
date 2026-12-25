---
'@namzu/cli': patch
---

A scheduled run that starts more than 20 minutes after its time is now told it is late and when it was due, so "today" and "since last time" are read from the current time. A run started by hand is told that too.
