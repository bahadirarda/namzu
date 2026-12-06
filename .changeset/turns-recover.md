---
"@namzu/sdk": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

A reply no longer ends because a provider was briefly unavailable or a conversation file was held by another program. The Desktop engine host waits out a paused network, server or rate-limit failure and resumes the same reply (up to four times, in view of the person), the session log waits out a short hold on append before failing the record, and a failed reply's Try again and Details are icons with a tooltip that says why an action is unavailable. Nothing to change on upgrade.
