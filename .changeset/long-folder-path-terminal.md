---
'@namzu/cli': patch
---

The terminal no longer stops with "an unexpected problem" when the folder paths are too long for a local socket (a long `NAMZU_HOME` together with a long temporary folder). It opens as usual, says that messaging between terminals is unavailable (`--debug` shows why), and keeps your Namzu network off. A shorter `NAMZU_HOME` or `TMPDIR` turns both back on.
