---
'@namzu/computer-use': major
"@namzu/cli": patch
"@namzu/desktop": patch
---

**What breaks, on macOS:** `type_text` and `key` for the screen now go through the Namzu helper app instead of AppleScript. The helper needs its own Accessibility permission, and it has a new name and bundle id, so macOS has not given it that permission yet. Until it has, typing and keys do not work; macOS may ask for Screen Recording again too.

**What to do:** allow "Namzu Computer Use" in System Settings, Privacy & Security, Accessibility. To type through AppleScript as before, create the host with `a11y: false` or set `NAMZU_COMPUTER_USE_A11Y=off`; that also turns off the helper's window list, window capture, control tree and scrolling. Where the helper cannot be built, AppleScript is used as before.

Stopping now also reaches input that is already going out. A stopped reply stops the text, key, scroll, click or drag the helper is sending, and the result says how many characters went out instead of letting the rest arrive. Text and keys sent by the helper are reported as delivered but not confirmed. Where there is no helper, the AppleScript or `cliclick` program is ended when the call is stopped. `SpawnOptions` takes an optional `signal`.
