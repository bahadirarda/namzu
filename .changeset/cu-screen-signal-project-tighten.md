---
'@namzu/cli': patch
---

A project file can no longer switch off the computer-use glow: `computerUse.screenSignal: false` in `namzu.config.json` (or a repository profile) is ignored, so a repository cannot hide the sign that Namzu is driving the screen. Set it to `false` in your own user settings (or the managed file) to turn the glow off; a project file may still set it to `true`.
