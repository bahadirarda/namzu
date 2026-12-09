---
'@namzu/desktop': patch
'@namzu/cli': patch
---

The Scheduled tasks page no longer carries a line about background runs with a Turn off button. The switch lives in Settings, System, as "Run scheduled tasks in the background" ("Tasks keep running when Namzu is closed."), and a background service that could not start is named there with a Repair button. A refused Run now points at that Settings row. Nothing to change on your side; a choice you made before is kept.
