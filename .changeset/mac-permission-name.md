---
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

On macOS 27 and later, the permission that was called "Accessibility" is named "Device Control and
Data Access" everywhere Namzu names it: the Mac permissions card, the Computer Use bar, voice and
draft refusals, and the terminal. Older systems read as before. `@namzu/computer-use` exports
`macAccessibilityName()` for the name this Mac uses.
