---
'@namzu/cli': minor
---

Additive: `namzu/conversations/history` rows for a message that carried pictures gain an `attachmentRefs` list (`index`, `mediaType`, `bytes`), and a new `namzu/conversations/attachment` method returns one saved picture (up to 4 MiB) from its own conversation. Rows without pictures are unchanged; nothing a caller does needs to change.
