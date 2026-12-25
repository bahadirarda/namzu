---
'@namzu/desktop': patch
---

On macOS, a terminal opened on an engine the app had fetched by itself failed with a permission error, because the terminal helper was unpacked without permission to run. It is now unpacked able to run, and an engine fetched earlier is put right the next time the app uses it.
