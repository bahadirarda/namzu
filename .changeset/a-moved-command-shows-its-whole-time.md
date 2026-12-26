---
"@namzu/desktop": patch
---

In the list of background work, a command that moved to the background now counts its time from when it started, not from when it moved. A command that reaches its time limit while eight other background commands are running now moves to the background too, instead of being stopped as timed out.
