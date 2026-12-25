---
'@namzu/sdk': patch
---

A task update that changes nothing, such as a refused step back of its status, no longer writes the task's file again, so the file's time stays that of the last real change. What `update()` returns and the events it emits are as before.
