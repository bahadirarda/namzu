---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, `computer_use` now lists windows that are minimized or on another desktop, marked as such, and they can be named: `focus_window` takes a minimized window out of the Dock or goes to its desktop when the model asks for that window. Nothing else brings them forward. A window on another desktop cannot be reached while its application also has a window on this one; `focus_window` then says it did not come forward and moves nothing. New host method `listAwayWindows`, capability `awayWindows`, `WindowInfo.otherDesktop` and `A11yWindow.otherDesktop`. A window without a title is listed only when it is minimized, and seeing window titles needs Screen Recording.
