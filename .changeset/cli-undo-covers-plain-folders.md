---
'@namzu/cli': patch
---

A command that edits files in a project folder that is not a Git checkout (`sed -i`, a redirect, a script) is now recorded in the turn's undo history like one in a Git project, so `/restore` and Desktop's undo can put the files back. Before, such a turn only said that undo could not track the command. Folders over the scan limits, sandboxed calls, background jobs, overlapping commands and child work are still reported as not covered.
