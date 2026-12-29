---
'@namzu/computer-use': minor
'@namzu/desktop': patch
---

On Windows, Computer Use now knows a password field by the system's own mark instead of by words in its name, and neither types nor presses into one. A press on it, or a key that would write into it, is answered "not delivered"; a text with a Tab or a new line in it is checked again before each part. Tab, Shift+Tab, Escape and the keys that move about still pass. Where the window that would take the keys cannot be read, or a running host does not list the windows, nothing is sent. A window with more controls than one read lists is still answered for. A field that takes writing and does not say whether it takes a password is treated as one.

Package users: `A11yNode` has a new `secure` field, and the native helper's snapshot nodes carry it. A Windows read that is cut short by `maxNodes` or `maxDepth` now also lists, past the limit, a control that has the keyboard or is a password field.
