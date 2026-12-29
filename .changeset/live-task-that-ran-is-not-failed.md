---
'@namzu/desktop': patch
---

In live voice, a task whose steps went out and that then ended by itself is no longer told to the voice model as failed, so it is not asked for again as a whole, also where its answer says in words that it did something. A task with a computer call that failed or was refused after its last step is not told as succeeded.
