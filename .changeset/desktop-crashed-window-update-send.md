---
'@namzu/desktop': patch
---

A window whose page has crashed is no longer sent a program-update notice, which wrote an "Error sending from webContents" line to the log each time the window was reloaded.
