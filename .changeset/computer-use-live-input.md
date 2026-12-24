---
'@namzu/computer-use': minor
---

New, for macOS: live input, the input of a voice session that works the screen outside a model turn. All of it is new; code that does not use it keeps working.

- `SubprocessComputerUseHost.liveInput(input, signal, cancel?)` sends one key, hotkey, text, click, scroll, move, hold, release or drag (`LiveInput`, `LiveInputOutcome`). A click, drag or held button in an ordinary window of an app behind first brings that app and window to the front, as your own click would, except with command held and for a right or control click. `refuseApp` decides which apps take it. A `refused` outcome sent nothing, though the app may already have come to the front; `uncertain` may have. A refusal can name its `check`, and text that stopped partway says how many characters went out (`typed`).
- Also on the host: `liveEscapes` (Escape presses and, by count only, the person's own input), `forgetLiveTargets()`, `pressLiveSurface` (menu bar, Dock, menus, system panels), `pressApplicationIcon`, `bindWindow` and `noteAnswer()` (call it when a person answers your own approval prompt during `duringInterventionPrompt`).
- Host options: `onIntervention`, `verifyForegroundPointer` (with it, a `scroll` for no window answers `not_delivered`), `continuousWindowCapture`, `reserveWindowCapture`, `liveVisualTarget`, `liveDraftTarget`, `previewWindowTarget` and `previewApplicationIcon`. `QuietTarget` has an optional `requested` field.
- Exports: `LiveButton`, `LiveModifier`, `LiveHotkey`, `LIVE_HOTKEYS`, `LiveHeld`, `LiveSurfacePress`, `LiveTextWindow`, `liveTextWindowShape`, `LivePersonActivity`, `LivePersonCount`, `LivePersonKeys`, `LiveKeySent`, `liveDragShape`, `LIVE_DRAG_MAX_POINTS`, `LIVE_DRAG_MAX_LEG_MS`, `LIVE_DRAG_MAX_TOTAL_MS`, `LIVE_DRAG_STOPS`, `holdMacDock`.
- Drafts in a text field: `focusMacDraftAtPoint`, `readMacDraftBoundary`, `prepareMacTerminalDraft`, `prepareMacClearDraft`, `DRAFT_CHECKS`. After `draft_press_unconfirmed` the press may have happened, so send nothing more; `draft_owner_mismatch` means another app is at the point and nothing was pressed. `A11yError` has an optional `check`.

Also on macOS, for the computer tool: the `key` action takes `f13` to `f20` and `help`; a drag ends where it started if you press a key, a mouse button or the wheel, or press Escape; and a click or drag that could not go out whole fails (`input_not_sent`, `input_partial`) instead of reporting success. Live input needs the Mac helper of this release: rebuild one you sign yourself.
