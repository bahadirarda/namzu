---
'@namzu/cli': patch
---

New setting `computerUse.screenSignal` (default `true`): the glow along the screen edge while Namzu uses your computer. Set it to `false` if a screen recorder cannot leave the glow out. The working row now reads "Using your computer · Esc to stop" for the whole run, not only while one call is running. Computer use needs the new `@namzu/computer-use` for the glow.
