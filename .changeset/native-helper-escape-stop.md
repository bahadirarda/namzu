---
'@namzu/computer-use': minor
---

The native Windows helper can now end a computer-use burst on Escape, as the PowerShell monitor did. The helper registers one system hotkey for Escape from `lease.begin` to `lease.end` only (no keyboard hook, and no key is read; the helper's own Escape input gives it back for that call), and `NativeForegroundMonitor` stops the turn when it is pressed. New protocol fields: `monitor.start` answers `escapeAvailable`, `monitor.poll` answers `escapes` and an `escape` event kind, `lease.begin` answers `escapeAvailable`, `lease.end` answers `escapesDuring` and `personInputDuringBurst`, and `hooks` accepts `"escape"`; a helper that predates them is read as before. During a burst, other programs do not receive a person's Escape; outside one they do. When another program owns it the burst's result says Escape could not be registered. Nothing to do on your side.
