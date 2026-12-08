---
'@namzu/sdk': patch
---

The working doctrine now tells the model to search inside the project with `grep` and `glob` (never `/`, `~` or `/mnt`), to run the checks of the package it changed and judge lint by the changed files without stashing or resetting for a baseline, and to make an edit script fail when the old text is missing. Nothing in the API changes; a host that sets its own prompt text is unaffected.
