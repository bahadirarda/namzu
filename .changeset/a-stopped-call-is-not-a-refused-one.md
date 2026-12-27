---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A call that never ran because the turn was stopped, or because its question got no answer, is no longer reported as blocked: the app no longer says the action is not allowed, or counts it as not allowed. In the SDK its `tool_completed` event carries no `blocked` failure facts.
