---
'@namzu/desktop': patch
'@namzu/cli': patch
---

The Terminal pane in Namzu Desktop now starts a shell as soon as it opens, in the project folder or the home folder when the conversation has no project, instead of showing "No terminal is open"; closing the last terminal closes the pane. The terminal host also lets a terminal start in the home folder itself. Nothing to change on your side.
