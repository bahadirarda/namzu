---
"@namzu/computer-use": patch
"@namzu/desktop": patch
---

On a Mac, the screen helper now looks for a password field again at the moment it types, presses a key or sets a value, not only when the step was planned. A field that got the keyboard in between takes nothing: the answer says nothing was typed, or that only part of the text went out. Tab, Escape and the arrow, home, end and page keys still go.

A press of a control in a window behind that the app does not answer in time is now reported as possibly done, not as done.
