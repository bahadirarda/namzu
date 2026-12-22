---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS you can use your Mac while Namzu works. Moving the mouse no longer ends a task started from the Computer Use bar, and no longer refuses its clicks or typing. A key, click or scroll no longer ends the task either: Namzu sends nothing while you are busy, waits until you have left the computer alone for a second, looks at the screen again and goes on. An input that was due is dropped, never sent later, and text being typed stops where it is. Escape and Stop still end the task at once.

A live click, key, text, scroll or drag that meets your own input is refused with cause `'visual_input'` and is not sent afterwards, because it was aimed before you used the computer.

`SubprocessComputerUseHost` has a new option, `personInputIntervenes`. Return false while your keys, buttons and scrolling should hold a turn's input up instead of ending the turn: such an input answers `not_delivered` and the turn goes on. With `pointerMovementIntervenes` returning false, moving the mouse does not refuse the turn's input either. Without these options nothing changes.

With `verifyForegroundPointer`, which the Computer Use bar uses, a `scroll` action for no window now answers `not_delivered`: it went out system-wide, past your own pointer. Scroll inside a captured window instead.
