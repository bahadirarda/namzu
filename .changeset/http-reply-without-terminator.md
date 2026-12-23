---
'@namzu/http': patch
---

A streamed reply that already said why it stopped is now complete when the connection closes or fails before the stream's end marker. It is no longer reported as a network failure, which could ask for, and pay for, the same answer again.
