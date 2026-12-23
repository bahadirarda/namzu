---
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** the computer is now kept from idle sleep while a scheduled run is working, on battery too. The display still turns off, closing a laptop lid still sleeps, and nothing wakes a sleeping computer.

**To keep the old behaviour:** set `keepAwake: { scheduledRuns: false }` in your `config.yaml`. `keepAwake.onBattery: false` limits it to mains power instead. In the Desktop app the two sleep switches under Settings set the same values.

macOS uses `caffeinate` and Linux `systemd-inhibit`, where it exists. A run on native Windows or in WSL holds nothing itself; on Windows the Desktop app holds the computer awake while it is open. A project file cannot set `keepAwake`.
