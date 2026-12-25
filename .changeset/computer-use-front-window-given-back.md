---
'@namzu/computer-use': patch
---

On macOS, typing or a key that has to bring its window to the front (`delivery_mode: "foreground"`) now waits until you have been still for a moment, whatever app you are in, not only while you are away from the target. When it is out, the app you were in comes back to the front, unless you have chosen another app or used the computer in the meantime. `focus_window` still leaves the window in front, and "Use my keyboard and mouse: Never" still refuses it.
