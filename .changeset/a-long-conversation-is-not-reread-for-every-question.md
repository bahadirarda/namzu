---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Switching to a long conversation is quicker, and so is the conversation list: the engine no longer reads a conversation's whole log to answer whether it belongs to the project, and a list reads each log once. A conversation whose log is damaged is now listed as far as it can be read instead of making the whole list fail; opening it still refuses.
