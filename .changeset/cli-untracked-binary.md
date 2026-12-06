---
"@namzu/cli": patch
---

The host's project changes keep an untracked binary file as `untracked` and add `binary: true` to it, where it used to report status `binary`. A client that reads only the status now shows such a file as new instead of modified.
