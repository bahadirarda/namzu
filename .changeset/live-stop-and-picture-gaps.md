---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Live voice and screen control on macOS: what is taken back, stopped or planned on an old picture no longer reaches the screen.

- A command the voice service cancels while it waits no longer lets the rest of its shortcut, click or drag run. The bar's Stop button drops queued keys and clicks as Escape does. A task the engine stopped takes what waited for it with it.
- Keys, moves and held modifiers wait for a picture of the screen, also at the start of a session, and nothing planned before the picture came back after a gap is sent. A click after a task changed the screen needs a new move.
- One missing video report no longer turns pointer control off for the rest of the session, and the size of a closer look is known only once a frame shows it.
- Only your own stop gives work up: what the service interrupts is told to a new session as unfinished.
- A repeated action is answered as the one that ran was, a late cancellation of a finished command stops nothing, and a command first named as unknown is answered as one.
- After a voice session ends, a task typed into the same conversation is an ordinary task again.
- A key or text meant for an earlier clicked window is not sent, and no window is brought forward for it, once you have pressed, typed or scrolled.

`@namzu/computer-use`: `liveKey` and `liveText` of the macOS helper host take an optional `actionRevision`, the person's actions as of when the window was chosen. The `signal` given to `liveInput` (other than for a drag) and `pressLiveSurface` now also stops input the helper already has.

`@namzu/cli`: the desktop engine answers a new `namzu/computer/live-end` request.
