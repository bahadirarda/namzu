---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A scheduled task made in a conversation now posts its results into that conversation in the Desktop app, as the task's card says it will. Results already waiting show too. Each row says how the run ended, with its summary or reason and a button that opens the run. The rows are not part of the conversation's record and the model never reads them.

`@namzu/cli` adds the desktop host method `namzu/schedule/results`.
