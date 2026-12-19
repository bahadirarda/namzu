---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Live voice control on macOS now checks that an app has finished launching and waits briefly for a missing window, control, or row selection to appear. It refreshes observations without repeating a press. Diagnostics distinguish a target preview from a rejected press or an unverified outcome without logging screen text.
