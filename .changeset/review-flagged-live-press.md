---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, a live click you asked for no longer waits for your own mouse to rest, and it is refused before the press when another app's window, a sheet or a menu covers the point. Any point of a window larger than its picture can now be clicked.

A click the voice peer flags for approval stays on the review card for twenty seconds instead of five. If you approve it after its picture has expired, Namzu places the same spot again and presses only if the control there still has that name. A flagged request is never queued behind a running task. A click that was refused before it was sent is now reported as not sent, and requests queued behind it ask to be repeated.

`QuietTarget` has a new optional `requested` field. The optional `quiet` callback for macOS receives it as a third argument. Existing callers need no change.
