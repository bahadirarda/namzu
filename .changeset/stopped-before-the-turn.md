---
'@namzu/sdk': minor
'@namzu/cli': minor
---

A `session/prompt` that is stopped before its turn starts now answers `notSent: true` beside `stopReason: 'cancelled'`, so a front end can keep the message instead of treating it as part of the conversation. The field is new and optional; a client that ignores it behaves as before.
