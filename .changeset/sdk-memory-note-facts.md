---
'@namzu/sdk': minor
---

`save_memory` and `update_memory` now report the note's text in a new `memory` kind of tool facts, on success and, with the reason in `error`, when a name conflict or a missing note kept it from being saved. A rejected or secret-bearing note is not reported.
