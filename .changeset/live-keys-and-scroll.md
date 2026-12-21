---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

The Computer Use bar now runs the voice model's keyboard, scroll and timing commands, the same ones the live session uses: `computer.press`, `computer.hold`, `computer.release`, `computer.scroll`, `computer.sleep` and `computer.wait`. A shortcut is a hold, a press and a release. A scroll goes where the last move put the pointer. Each command gets a result in the live service's form, with a code and a short reason when it did not run. Keys and scrolling need Full access.

A key goes only to the window that has the keyboard. A scroll goes only to the window a person sees at the point. Both go to that app alone, so the person's own pointer does not move. Nothing is sent in these cases:

- the screen is locked
- the person is typing, clicking or scrolling
- Escape was pressed, or, for a key, a secure field is active
- a task is using the computer
- the window is Namzu's own, or a macOS sign-in or consent window

Keys follow the same app rules as the `key` action. A terminal, an editor, a remote-desktop client or a denied app never takes them. A browser takes only keys that move the page, unless browser windows are set to let computer use act there. A key that may have gone out is never answered, so nothing invites the model to send it again. `computer.hotkey` is answered as unavailable.

New in `@namzu/sdk`: `liveKeyAllowed` and `liveWheelAllowed`, the app rules for live keys and wheel input. New in `@namzu/computer-use`: `SubprocessComputerUseHost.liveInput` and the `LiveInput`, `LiveInputOutcome` and `LiveModifier` types. Nothing existing changed, so there is nothing to update.
