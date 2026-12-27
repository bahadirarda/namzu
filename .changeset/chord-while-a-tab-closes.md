---
'@namzu/desktop': patch
---

A shortcut that steps to another conversation or tab is no longer lost when it is pressed just after the last one. With the tab strip hidden, the conversation you stepped to is on screen while the one before it is still closing, and a second step pressed in that moment did nothing. It now runs as soon as the close has finished.
