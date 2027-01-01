---
'@namzu/desktop': patch
---

New: the desktop release can build Namzu for Mac, for Apple silicon and Intel, beside the Windows installer. It needs macOS 13, and macOS 14 for screen control. It installs from a disk image, offers to move to Applications when opened from there, and updates itself from inside the app. Its screen control helper comes built, so Apple's developer tools are not needed. The agent's commands run the Node, npm and git you have in your terminal; the Node and npm inside the app only fill in what is missing. A Mac package is published only when it is signed and notarised, so there is none to download yet. Nothing changes on Windows.
