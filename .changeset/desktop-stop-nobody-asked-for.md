---
'@namzu/desktop': patch
'@namzu/sdk': patch
---

A reply that Namzu's engine ends as stopped while nobody pressed Stop no longer reads "Stopped." with no answer. Desktop shows "Namzu stopped this reply by itself; nothing you did caused it", keeps the conversation, and records an `unasked-stop` diagnostic; "Stopped." stays for a stop you, the working pill, your voice or Send now asked for. The SDK writes an error line to the log when an approval request fails and so stops a turn, so such a stop has a named cause. Nothing a caller does has to change.
