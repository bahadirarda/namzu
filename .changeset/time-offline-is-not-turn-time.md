---
"@namzu/sdk": minor
---

A turn's time limit (`timeoutMs`) no longer counts the time its own request had no connection to the provider, when the turn waits for it (`retry.connectionWait`). A turn that waited out a long outage is no longer ended for the outage, and the checkpoint's `guards.elapsedMs` leaves the same time out. The exported `CheckpointManager` has a new method, `discountElapsed(ms)`.
