---
"@namzu/cli": patch
---

An engine started by the Desktop app can tell the conversation on screen before it has loaded everything else: the app names it in `NAMZU_FIRST_READ`, and the engine writes one `namzu/first-read` notification ahead of its answer to `initialize`. Without the variable nothing changes, and a client that does not know the notification can ignore it.
