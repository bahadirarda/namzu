---
'@namzu/computer-use': minor
---

`readMacSystemShortcuts` says, for each shortcut you name, whether the person's macOS settings already use those keys, so that an app can leave them alone instead of registering over them. It reads through the Mac helper, builds nothing and asks for no access, and answers `undefined` when the helper is not built yet. It cannot tell which keys another app holds.
