---
'@namzu/desktop': patch
---

An engine that was put to sleep now stays asleep while the tasks list is on screen. The list read it again every two seconds, which started the engine right after each stop. While the engine sleeps the list shows the workflow runs it last read. Finished commands are held only by the engine, so they leave the list when it sleeps.
