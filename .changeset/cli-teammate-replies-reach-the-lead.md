---
'@namzu/cli': patch
---

A teammate's answer reaches the lead more reliably. Pressing Esc while the lead waits for a teammate (`wait_for_task`) ends the wait only: before, it also stopped the teammate, so the answer never came. An answer that arrives after the conversation it was for was cleared or replaced is now shown as a row (`Message from @name (for an earlier conversation)`) instead of vanishing, and one held back behind an open question is no longer erased when the screen refreshes. The `send_message` reply to the lead now says the answer arrives by itself, so the lead ends its turn instead of polling and tells you when it comes. Nothing a caller does has to change.
