---
'@namzu/cli': patch
---

The terminal reads about 160 KB less code before its first screen. The parser for a plugin's hook module is now a file of its own, `dist/vendor/acorn.cjs`, read when the first such module is, and the live voice exchange is loaded by the first screen task. Nothing to change.
