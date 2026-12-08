---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A turn spends less time between a tool result and the next request. The memory store no longer flushes its lock file to the disk on every read and write, and in a project with more than 6,000 paths the file-undo snapshot gives up after one listing instead of listing the folder twice before and after every command. No setting changes; undo, resume and the permission floors behave as before.
