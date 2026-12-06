---
'@namzu/computer-use': minor
---

The native Windows helper can now end a computer-use burst on Escape, as the PowerShell monitor did. While its monitor runs the helper registers one system hotkey for Escape (no keyboard hook, and no key is read), and `NativeForegroundMonitor` stops the turn when it is pressed. New protocol fields: `monitor.start` answers `escapeAvailable`, `monitor.poll` answers `escapes` and an `escape` event kind, `lease.end` answers `escapesDuring` and `personInputDuringBurst`, and `hooks` accepts `"escape"`; a helper that predates them is read as before. While the hotkey is held, other programs do not receive Escape. When another program owns it the burst's result says Escape could not be registered. Nothing to do on your side.
