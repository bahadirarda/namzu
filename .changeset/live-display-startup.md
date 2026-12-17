---
"@namzu/computer-use": patch
"@namzu/cli": patch
---

The Mac control bar can read the display scale from the running Namzu Computer Use app before its first click. Older helpers keep using the system display report. A live selection can start while the model settings load.

When a switch or checkbox takes time to update, Namzu checks its state once more without clicking again. If the state changes before the click, Namzu stops.
