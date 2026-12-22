---
'@namzu/desktop': patch
'@namzu/computer-use': minor
'@namzu/cli': patch
---

Live voice and screen control on macOS: less can still happen after it was stopped or taken back.

- A drop taken back while it is being checked no longer drops. The window under the pointer and the drag clipboard are checked again right before a drop.
- A drag, text or shortcut already on its way is stopped when live control ends or a turn starts.
- A shortcut is not typed as plain keys when its modifier is cancelled or a task takes the keyboard first.
- One session's holds and releases no longer change what another session has queued or is told.
- Holding one side's modifier no longer blocks a tap of the other side.
- Clicking or dragging a panel you drew no longer hides your own click elsewhere, panels take presses only inside their own bounds, and dragging one off the screen no longer leaves the button stuck.
- The bar says "Waiting for the microphone" when the microphone is away, not "Voice paused".

For callers of `@namzu/computer-use`: the person activity read by `liveEscapes` can carry `scopes.press`, button presses alone. `forgetLiveTargets` now also stops a live drag that has already started. The macOS helper and the TypeScript package must be updated together.
