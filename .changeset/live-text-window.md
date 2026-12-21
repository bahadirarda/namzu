---
"@namzu/cli": patch
---

The desktop's live input request, `namzu/computer/live-input`, can hold a typed text to one window. A `text` input may now carry `window: { hwnd, pid, app }`: the window a live click just reached, its process, and the app's name. The engine passes it to the computer host, which types only into that window, while it has the keyboard and its app has that name, and refuses the text with `visual_owner` otherwise.

The window must have exactly those three keys, a window number from 1 to 4294967295, a process id from 1 to 2147483647 and a plain app name, as `liveTextWindowShape` of `@namzu/computer-use` checks. Any other window, or a window on any other kind of input, is rejected as an invalid live input before anything is sent, as an unknown key already was. A text without a window goes to the window that has the keyboard, as before.

A live click that went out now answers with the `hwnd` and `pid` of the window it reached, when the computer host names both.
