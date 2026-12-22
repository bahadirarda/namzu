---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Live voice and screen control on macOS now keep what you stopped stopped, and send less on a picture that no longer counts.

- Escape and a spoken stop also drop the command still arriving, the ones waiting behind it and a text, key, click or scroll that has not gone out yet. A session that replaces a lost one does not go on with work you stopped, and one Escape is not missed while it is being replaced.
- A queued click is not sent after a task changed the screen. Keys and text are not sent after a gap in the picture, or before a replacement session has seen the screen. A held letter key counts as you using the computer.
- A text or key no longer goes to a window clicked earlier once you have used the computer or the session was replaced.
- A lost session is not resumed under another signed-in account: start voice again instead.
- A task typed in the bar outside a voice session ends when you take over, as it did before. Inside one it waits until you are done.
- A question and two detail requests in one reply are each answered, and repeating an action that already ran is no longer reported as failed.
- A sharper inspection picture keeps the bitrate cap agreed for the call.

`SubprocessComputerUseHost` has a new method, `forgetLiveTargets()`: call it when another session takes over the shared screen, so that earlier live input no longer says where the keyboard is. The `cancel` signal of `liveInput` now also stops input the macOS helper already has.
