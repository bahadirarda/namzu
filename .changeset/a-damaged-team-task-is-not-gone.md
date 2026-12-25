---
'@namzu/desktop': patch
'@namzu/cli': patch
'@namzu/sdk': minor
---

A damaged task file in a team's list made that task disappear from Activity as if it had been removed. The list now reports that it could not be read, and what was shown stays. `FileTaskStore` gained `listStrict()`, which rejects a record it cannot read, one without a required task field and one whose id is not that of its file; `list()` reads as before.
