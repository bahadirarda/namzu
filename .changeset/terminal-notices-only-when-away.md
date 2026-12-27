---
'@namzu/cli': major
---

The terminal app now holds a notification back while your terminal says it has focus, so you are only notified when you are looking elsewhere. A terminal that does not report focus is notified as before, and hooks and the sound are unchanged. To be notified every time, set `tui.notifyWhen: always` (also the "When to notify" row under Notifications in `/config`).
