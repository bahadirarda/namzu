---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A reply that was on the screen when the app was closed is there when the conversation is opened again. Closing while the reply was still being written, or just after it appeared and before the turn ended, could leave only the line saying Namzu had been closed. It comes back with the sources it cited. A reply the provider declined, or one withdrawn to be asked for again, is not brought back. For SDK hosts: a turn closed by its consumer records `message_completed` for the open message, and a reply the provider filtered now has the stop reason `refusal` also when it was the closing reply of a limit (it said `forced_finalize`).
