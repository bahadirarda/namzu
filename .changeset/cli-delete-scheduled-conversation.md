---
'@namzu/cli': patch
---

`namzu/conversations/delete` refuses, saying so in words, when a scheduled task returns its results to the conversation, instead of leaving the task pointing at a conversation that no longer exists. Change or remove the task, then delete the conversation. Nothing else a caller does has to change.
