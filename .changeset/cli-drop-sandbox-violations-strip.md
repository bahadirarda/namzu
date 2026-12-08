---
'@namzu/cli': patch
---

The terminal no longer strips a `<sandbox_violations>` block from a failed tool's text; nothing produced one, and a tool whose own output contained that text is now shown as written.
