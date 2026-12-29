---
'@namzu/desktop': patch
---

On Windows the app no longer starts PowerShell while its first window is loading. Whether the connection is metered is asked once the first screen is up, still before anything the app downloads by itself is looked for.
