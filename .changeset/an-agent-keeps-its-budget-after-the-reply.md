---
"@namzu/cli": patch
"@namzu/desktop": patch
---

A background agent that was still working after its reply ended could fail with "Cannot replace or remove an existing token budget account" when something small was counted to that reply afterwards, such as the suggested next message. It is now counted on the same record the agent writes.
