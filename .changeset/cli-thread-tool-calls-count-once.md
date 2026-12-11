---
"@namzu/cli": patch
---

A thread's tool-call total no longer counts a call twice when the engine announces it twice before it finishes, so the number shown while it works is the one it shows after a relaunch. A saved conversation also marks a turn in which the model thought, so the app can keep that turn's "Worked for" line. Nothing to change on your side.
