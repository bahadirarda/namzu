---
'@namzu/cli': patch
---

A scheduled run you continue in a terminal is no longer offered `schedule_self` when the job's own rules deny it. A call to it was already refused; a new run never offered it.
