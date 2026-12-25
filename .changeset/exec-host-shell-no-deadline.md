---
"@namzu/sdk": minor
---

`execHostShell` accepts a call without `timeout`: the command then has no deadline and ends by itself, on the caller's `signal`, or at the output file limit.
