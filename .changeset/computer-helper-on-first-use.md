---
'@namzu/cli': patch
'@namzu/computer-use': minor
'@namzu/desktop': patch
---

With computer use switched on, a message no longer waits for the computer helper, and no longer starts it. The tool is in the first request as before; the helper starts at the first action that needs it, and "Starting the computer helper" shows only while an action is waiting for it. What only a start can tell, such as a missing permission or why the helper could not start, is said in that action's result. A helper that cannot start is therefore found at the first action, not when the conversation opens; switching computer use off and on tries again, as before.

The tool's description is now written from what the computer is expected to have and does not change when the helper comes up, so the start of a request stays the same for the whole conversation. An action this computer turns out not to have is refused when it is called.

`@namzu/computer-use` adds `planComputerUseHost()`, which describes the host this machine is expected to have without starting anything.

Stopping the action that is waiting for the helper, closing its approval request or closing the conversation now gives the start up, and a later action starts it again. The first action keeps the usual two-minute limit once the helper is up. Before the helper is up, a computer action counts as one that shares the screen, so the screen question is asked first. Switching computer use off also stops a screen task that is still running. When a screen task cannot take its last picture, the result says why.

`@namzu/computer-use` also adds `initialize({ signal })` on `SubprocessComputerUseHost` and an `onProgress` notice option (in `windows`, and on the macOS helper functions) for messages that only matter while a build or download runs; without it they still go to `onNotice`.
