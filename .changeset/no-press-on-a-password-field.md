---
'@namzu/computer-use': patch
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A password field is no longer pressed. On a Mac, a press by reference, a click or a drag that lands on one is not sent, and the model is told that it is a password field and that the person does this step. Where the Mac accessibility helper is not available, no key or text is sent while a password field has the keyboard, and a click on one is looked for first, which adds a short moment to each click there. A press on a control the application marks as a password field is refused on every system. Focusing such a field still works, so that the person can type into it.
