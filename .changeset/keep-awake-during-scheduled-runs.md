---
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** the computer is now kept from idle sleep while a scheduled run is working, on battery too. The display still turns off, closing a laptop lid still sleeps, and nothing wakes a sleeping computer.

**To keep the old behaviour:** for runs on macOS and Linux, set `keepAwake: { scheduledRuns: false }` in your `config.yaml`; `keepAwake.onBattery: false` limits it to mains power instead. The Desktop app holds the computer by its own switches, which editing `config.yaml` does not change: turn off "Keep computer awake while Namzu works" (it covers conversations too) or "Keep awake on battery power" in its Settings. Those switches also write the two values above.

A run uses `caffeinate` on macOS and `systemd-inhibit`, where it exists, on Linux. A run on native Windows or in WSL holds nothing itself; on Windows the running Desktop app holds the computer awake while the run works. "Keep computer awake", for as long as the app is open, is a separate switch and stays off unless you turn it on. A project file cannot set `keepAwake`.
