---
"@namzu/computer-use": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

With Full access, the live voice model now works the screen itself: it clicks a field and types into it, and the words appear while it is still writing them. Before, text had to pass a check of the field, was limited to 240 characters, and anything the check could not read was handed to a slower task that often stopped before it finished.

- Text and keys go to the window that was clicked last. If it is behind another window, it comes to the front first, as after a person's click. The pointer does not move.
- A click no longer needs something drawn at the point, so an empty page or text area can be clicked.
- A click runs at once instead of waiting 150 ms for a name, and the steps the model planned from one picture run in order after it.
- Text still never goes to a password field or a terminal.
