---
'@namzu/cli': patch
---

The reminder that tells the model a file it read has changed no longer depends on how fast the machine is. The line diff was cut off by a two-second clock, so on a loaded machine the changed lines were dropped or came out partial; it is now bounded by the amount of work, and a large change is shown as one replaced block. Nothing to do on upgrade.
