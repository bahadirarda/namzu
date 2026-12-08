---
'@namzu/cli': patch
---

`namzu extension validate` no longer warns that the file name of a correctly signed brand pack is wrong. A brand pack is now checked against `<id>-<version>.nzx` or `<id>-<version>-<platform>.nzx` (any platform name an extension manifest allows) instead of always asking for a platform. Nothing a caller does has to change.
