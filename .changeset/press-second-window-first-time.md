---
"@namzu/computer-use": patch
"@namzu/desktop": patch
---

On macOS, a live click on a window that is not the focused window of its app now reaches the control the first time. Before, the app could spend that click on focusing the window, and the click was still reported as sent.
