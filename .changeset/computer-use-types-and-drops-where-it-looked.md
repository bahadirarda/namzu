---
'@namzu/computer-use': patch
'@namzu/sdk': patch
---

On macOS, text typed with no window named now stops when another app takes the keyboard between two characters, and a space is not sent once the keyboard has moved onto a button. A drag in a window does not let go on a password field that came under it on the way: its button comes up where it started, and a drag that did not go out whole is reported as not sent or as partway. Without the helper, text cut short at a password field now ends the batch. When the helper does not answer after a click, a drag, a key or typed text was asked for, the result now says the input may have been sent, instead of failing as if nothing had happened.

After a press on a control by ref, `computer_use` waits for and returns the window that control is in, also when another window was read in between. After `ui_do`, a later step that names a control looks in the window the press went to.
