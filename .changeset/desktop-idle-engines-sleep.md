---
'@namzu/desktop': patch
---

Namzu Desktop no longer keeps one running engine per saved project for as long as it is open. A project nobody has used for 15 minutes, and the longest unused ones beyond six (one more for every 3 GiB of memory), have their engine stopped and started again by the next message, with the conversation where it was and no error shown. A reply, a question waiting for you, a terminal tab, a background job or a workflow run keeps its engine awake. Projects that were only restored at launch, with nothing open on them, are listed and then put to sleep. Nothing changes for what you see.
