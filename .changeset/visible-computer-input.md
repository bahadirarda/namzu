---
"@namzu/sdk": minor
"@namzu/computer-use": minor
---

Hosts can opt into `requireFocusedWindow` to check a target window before each input step, including inside a batch. Hosts that omit the option keep their existing delivery behavior.

Set a fresh `TurnConfig.computerCommandPrefix` for an action turn to accept one complete command line or a closed native call when only `computer_use` is offered. The step ends before the provider's final message and the call goes through normal validation and review. Missing token counts are estimated at this boundary.

On hosts with window controls and window capture, `requireFocusedWindow` also offers `focus_window_by_title`. Pass the app name and document title to focus a uniquely matching window. Ambiguous and minimized targets are refused. With post-action screenshots enabled, use the returned window image for the next step.

On macOS, the native computer host can report delivered pointer actions in desktop points through `onPointer`. The callback follows the screen signal setting and carries no typed text or image data.

The macOS helper skips reactivating a window when Accessibility confirms the exact window already has focus. Foreground keyboard input stops if a previously focused window lost focus or the helper reports a different target.
