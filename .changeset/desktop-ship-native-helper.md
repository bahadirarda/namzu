---
'@namzu/desktop': patch
---

The Windows installer now carries the native helper, and the app hands it to the engine, so computer use on Windows reads and drives the desktop through it instead of running PowerShell scripts. Nothing to do: a helper path you set yourself in `NAMZU_NATIVE_HELPER` is still used instead.
