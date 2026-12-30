---
'@namzu/cli': patch
---

A file the scheduler could write only in part, as on a nearly full disk, is now written whole or not
at all, and no temporary file is left behind.
