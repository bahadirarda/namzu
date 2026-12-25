---
'@namzu/desktop': patch
---

Removing a conversation while the app was still reopening it could be refused as active work, and a closed tab's gone conversation stayed in the list. The removal now waits for the reopening to finish.
