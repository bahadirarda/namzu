---
"@namzu/cli": minor
"@namzu/desktop": patch
---

A reply you stopped is no longer continued when the network returns, a return that happens while the reply is still closing is not missed, and the card says when Namzu continues it by itself. `namzu/sessions/retry` accepts `afterOutage`.
