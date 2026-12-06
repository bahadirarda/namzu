---
'@namzu/computer-use': minor
---

The Windows desktop driver Namzu downloads is now cua-driver 0.73.1 (it was 0.38.0): a 33 MB archive for x64 or 31 MB for arm64, checked against the hashes pinned in the package as before, fetched into `<NAMZU_HOME>/computer-use/cua-driver/0.73.1/` on first use; the older folder is removed. This build clicks the right monitor when one sits left of or above the primary. A cua-driver you point Namzu at yourself (`NAMZU_CUA_DRIVER=<path>`) older than 0.71.0 is now refused with a one-sentence message instead of being driven; update it or unset the variable to use the pinned build. Toggle and select results now use the driver's own verdict (a confirmed effect, partial delivery, a recommended next step), and a click, drag, scroll or move to a point outside the display the last screenshot showed is not sent and says so.
