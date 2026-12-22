---
'@namzu/desktop': patch
---

"Restart to update" pressed in Settings now restarts when nothing is in the way, instead of waiting for Settings to be closed, and a notice on screen no longer holds it back. A restart now also waits, and says so, while an edit is unsaved, while a terminal you used is still open or while a program is updating. Trying again after a failed update waits for running work the same way the first try does.
