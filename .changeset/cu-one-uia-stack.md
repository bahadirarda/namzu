---
'@namzu/computer-use': minor
---

On Windows, a toggle, expand, collapse or select of a control now goes through the native helper's UI Automation pattern, with the helper's own read-back, when the helper is running and finds the same control as cua-driver; otherwise cua-driver does it as before. Nothing breaks and no setting changes: refs, tool text and the `NAMZU_NATIVE_HELPER` setting are the same. A toggle that did not change now reports "pressed, nothing changed" and is safe to send again.
