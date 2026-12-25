---
"@namzu/desktop": patch
---

Restarting or pausing a project while the app was still reading from it no longer writes "Error occurred in handler" lines to the app's log. The window is told the same thing as before.
