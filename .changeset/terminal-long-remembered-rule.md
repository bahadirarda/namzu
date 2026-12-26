---
'@namzu/cli': patch
---

Accepting "don't ask again" for a very long command no longer leaves the permission question stuck. A rule too long for the permission check is not remembered: the command is approved once and a line says so.
