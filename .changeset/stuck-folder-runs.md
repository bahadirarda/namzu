---
"@namzu/cli": patch
"@namzu/desktop": patch
---

A scheduled task whose folder does not answer (a network drive that stopped responding) no longer holds the scheduled runs of other tasks. The folder is given three seconds, and several folders are asked at once; if one does not answer, that task's run waits, the others start, and the waiting run starts once the folder answers.
