---
'@namzu/desktop': patch
---

On macOS, terminals open again while an engine the app fetched by itself is running. The terminal helper was unpacked without permission to run, so every terminal tab failed with a permission error.
