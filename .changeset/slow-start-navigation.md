---
'@namzu/desktop': patch
---

Fixed two ways a slow start could pull you back. Choosing a folder, or opening a project from the sidebar, while the last tab was still being restored no longer lets that restore take the screen again afterwards. Another project connecting no longer wakes the "folder can't be found" page of a project whose folder is still gone. Nothing changes for a normal start.
