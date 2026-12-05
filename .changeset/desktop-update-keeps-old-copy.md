---
'@namzu/desktop': patch
---

Updating Desktop on Windows no longer removes the installed copy before the new one is in place. The installer keeps the old folder beside the new one until the new copy is complete, puts it back and starts it again if the update fails, and recovers it on the next run if the installer itself was stopped. Nothing to do on your side; conversations and settings are never touched.
