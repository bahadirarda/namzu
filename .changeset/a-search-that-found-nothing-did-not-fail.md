---
'@namzu/sdk': minor
---

A search that finds nothing is no longer read as a failure in PowerShell or in the background:
`powershell` returns success with an `exitNote` when `rg`, `grep`, `egrep`, `fgrep`, `git grep` or
`git diff` itself exits 1 and PowerShell reported no error on the way, so a program that is not
installed stays a failure. A finished `bash` `BackgroundJob` carries the same `exitNote`; a
PowerShell job never does. The notice the model gets for such a job says it completed.
`backgroundJobs.adopt` accepts `shell: 'powershell'`. A real failure is
unchanged.
