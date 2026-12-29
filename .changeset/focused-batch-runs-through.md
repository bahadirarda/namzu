---
'@namzu/sdk': patch
'@namzu/cli': patch
---

computer_use with `requireFocusedWindow` (the floating bar and voice panel) runs a batch through: it no longer stops between typing and Enter, a click or a button, or between a click and the keys after it, so those steps do not have to be sent again. Each step is still checked as before: the exact window must be in front, a password field refuses keys, typing that stopped partway ends the batch, and the question before sending, deleting or paying is asked first.
