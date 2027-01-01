---
'@namzu/cli': patch
---

Fixed: adding a plugin from a git address on a machine where `git` answers as a program that is not there (exit code 127) now says that Git is needed, not that the fetch failed.
