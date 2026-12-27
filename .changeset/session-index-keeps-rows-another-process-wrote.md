---
'@namzu/sdk': patch
---

The session index no longer drops the row of a conversation that another process created while it was catching up, and a refresh whose rows were removed under it reads that log again from the start. Before, this could refuse a write with "The records for session … start at seq 2, which does not continue the indexed head (seq 0)", for example when moving a conversation to a project that had just been opened.
