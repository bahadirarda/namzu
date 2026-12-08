---
'@namzu/sdk': minor
---

Adds `readShellLine` and `shellPathAccess` (with their types) to the exports, so a host can read which paths a shell line reads and writes the same way the gate does, and hands a `predicate` rule the call's `sessionId`. Nothing existing changes.
