---
'@namzu/cli': patch
'@namzu/desktop': patch
---

A folder removed from a project now stays removed. Conversations opened afterwards no longer get it
back, a conversation already open drops it before its next reply starts, and removing it in Edit
project stops the work set to run in it. A project that is paused or not connected is no longer
overwritten by the New project form when its folder is chosen again. Desktop also asks the engine
about a project's threads again, so it no longer sleeps or quits over working threads without a word.
