---
"@namzu/cli": patch
---

The terminal app opens a little sooner, and most other commands do too. The files of the bundle that
the same commands read are now one file, so Node has about 140 fewer files to find and link before
the first screen. Nothing changes in what you see or type, and there is nothing to do.
