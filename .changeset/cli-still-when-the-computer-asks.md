---
'@namzu/cli': major
---

The terminal app now stays still by itself when the computer asks for it. Where `tui.reducedMotion` is not set, the working line and the message box no longer animate if the system's "reduce motion" setting is on (macOS, Windows, Linux desktops that publish it), and a screen reader found running at the first such launch saves `tui.reducedMotion: true`. Before, an unset `tui.reducedMotion` always meant moving; to keep that whatever the computer says, set `tui.reducedMotion: false` or run `/config motion off`.
