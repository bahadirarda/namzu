---
'@namzu/computer-use': minor
---

`resolveCuaDriver` takes `bundledPath` (set from `NAMZU_CUA_DRIVER_BUNDLED`): a `cua-driver.exe` an app carries. It is used with no download only when its size and SHA-256 are the pinned build's; any other file there is ignored and the cache and the download decide, as before. `ResolvedCuaDriver.source` gains `'bundled'`; code that switches over the four-value union exhaustively needs a case for it. Setting nothing changes nothing.
