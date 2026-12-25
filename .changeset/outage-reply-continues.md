---
'@namzu/desktop': patch
'@namzu/cli': minor
---

A reply that a network outage stopped now continues by itself when the connection comes back or the computer wakes. Before, after about three minutes offline it waited for you to press Try again. It goes on once, the same way Try again would, and only where that is safe: not after you stopped it, sent another message or continued without it, not while it waits for you to do something, not where the service had already run a tool in the cut reply, and not in a project with "Continue automatically" turned off. While you are waiting the card says so. `namzu/sessions/retry` accepts `afterOutage`.
