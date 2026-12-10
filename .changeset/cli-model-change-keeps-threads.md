---
'@namzu/cli': patch
---

Changing a project conversation's model while a thread is at work is refused with a message to pause or stop the threads first, instead of closing the engine and cutting them short. A queued thread held for the Overview also reads as interrupted before the engine is open, as it does after it opens.
