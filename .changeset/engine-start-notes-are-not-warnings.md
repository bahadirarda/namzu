---
'@namzu/desktop': patch
---

The diagnostic log no longer records the engine's ordinary start notes as warnings with the reason "unclassified", so a real failure stands out. A warning or an error from the engine is logged as before, and no line's text is written to the log.
