---
'@namzu/cli': patch
---

Undo history in a folder that is not a Git checkout works under a non-English locale: the check for "not a git repository" now asks Git for its English message, so edits a command makes there are recorded instead of the snapshot failing.
