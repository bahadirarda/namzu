---
'@namzu/computer-use': patch
---

On macOS, a mouse button the helper is holding is now lifted even if the helper crashes or is
force-quit: a small second process of the helper waits for it to end and releases the button where
it went down, so nothing is dropped. Locking the screen or putting the Mac to sleep also ends a drag
that is under way, with nothing dropped.
