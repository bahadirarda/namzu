---
'@namzu/computer-use': patch
---

Text no longer goes into a password field by the ways the host types for the caller. On Windows, choosing in a
list by keyboard stops when a password field or another text box holds the focus, and filling a text box stops
when the box is gone and something else holds it. A classic password box takes no text by window message. A
large window's outline lists the control in focus wherever it is, so the caller can judge it. On macOS, typed
text stops at a tab or a return that moves the keyboard into a password field.
