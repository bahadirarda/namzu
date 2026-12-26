---
"@namzu/sdk": minor
"@namzu/computer-use": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

`computer_use` can act on a control it has not read yet. A new action, `ui_named {role, name, action, value, commits}`, names a control by its role and whole name; it is looked up on the screen when the step runs, with a short wait for it to appear, so one batch can open a menu, choose, fill in a dialog and press. Two controls that fit, or none, stop the batch and say so. A step the model marks as sending, deleting or paying is not run on a control it has not been shown, and a press that answers a dialog holding only words and buttons is not run before the model has been shown what the dialog says; after such a named press, ENTER is held back the same way.

`set_value` on a drop-down list now chooses the entry with that name in one step: it opens the list, presses the entry and reads the choice back. On macOS, sheets and dialog windows carry the `modal` state.
