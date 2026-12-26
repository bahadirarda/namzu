---
'@namzu/desktop': patch
---

The app no longer writes a possible-memory-leak warning to its log in normal use. Nothing was leaking: the window listens for engine events in more places than the default limit allows.
