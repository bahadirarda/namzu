---
'@namzu/sdk': patch
---

A shell command that starts with `cd <folder> &&` where the folder is the one the call already runs in now runs without that `cd`, and is reviewed without it, so it no longer asks for approval as a compound; the result says the `cd` was dropped. A `cd` to another folder is unchanged. The PowerShell tool description tells the model to use absolute paths instead of `Set-Location`. Nothing a caller does has to change.
