---
'@namzu/desktop': patch
---

When the engine lists no model service at start (its read of the saved key hit a lock or a scan), Desktop now asks it once to look again and reads the list again, instead of showing "Connect a model to start" for a key that is saved.
