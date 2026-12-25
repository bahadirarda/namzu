---
'@namzu/sdk': minor
---

Additions for hosts that build voice or floating-bar computer use. Nothing existing needs a change.

- App rules for live input: `liveKeyAllowed`, `liveWheelAllowed`, `liveShortcutAllowed` and `liveEditorMayHoldTerminal`. Pass `terminalChecked` only when you send nothing to such an editor while its terminal has the keyboard.
- `panelTools` says which computer tools a spoken request may need, reading only the words outside quotes. `panelActionWarning(text, { observing: true })` treats "is open" as a description of a screen, not as a claim of a finished action.
- `redactSecrets` and `subscriptionAccountScope` are exported.
- `turn_completed` and the ACP `turn_ended` update carry optional `panelReport`, `panelAppFrontmost`, `panelAppName`, `panelEffect`, `panelToggleOff` and `panelDraftInserted`.
- `createComputerUseTool` options: `allowVisibleControlPress`, `allowUnfocusedClick`, `bindWithoutPicture`, `requireVisibleInvoke`, `visualWindowObservations`, `onWindowList`, `onWindowFrame` and `onControlTree`; `screenshotAfterActions` also takes a function. Timing records say when each step started, how it ended and its delivery verdict.
- `ComputerUseHost` may implement `invokeVisible` and the experimental `bindWindow`, and report `windowKeyChords`; the tool then lists them under `commandProfile.commandChords`.
- With `requireFocusedWindow`, a batch stops before keys or text that follow a click, and a terminal screenshot attaches no control tree. With `TurnConfig.computerCommandPrefix`, `more` before a navigation key or Backspace lets a model propose the next edit in the same answer; each step is still reviewed.
