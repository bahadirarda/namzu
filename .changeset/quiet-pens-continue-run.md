---
'@namzu/cli': patch
---

A workflow that was running when the app closed now says after the restart that it was stopped, and offers Continue, also when its journal got its last line before the process exited. Before, such a run was listed as a plain "Stopped" with no way to continue it from the app.
