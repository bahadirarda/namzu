---
'@namzu/cli': patch
---

The parser for a plugin's hook module is now a file of its own, `dist/vendor/acorn.cjs`, read when the first such module is, so the terminal reads less code before its first screen. Nothing to change.
