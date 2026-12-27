---
'@namzu/sdk': minor
---

The facts of a `notebook_edit` call now say which cell changed: `ToolFacts` of kind `edit` has an optional `cell` with what happened (`replaced`, `inserted` or `deleted`), the cell's type and its source (the first 20,000 characters). `ToolNotebookCell` is exported.
