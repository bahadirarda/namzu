---
'@namzu/desktop': patch
---

Fixes in how a sent message and the work after it are shown:

- "Send again" on a message that was not sent moves it at once to where it will stand, and a refusal puts it back.
- Sending an edited message no longer marks the reply before it "Work incomplete", and an edit that joins a report Namzu began by itself no longer hides the earlier exchange.
- A message waiting in the list is not also drawn in the conversation as "Not sent".
- A thread panel stays at its end while the reply grows, and a message to a finished thread is not treated as arrived because the thread ran again.
- A collapsed project keeps its count of running conversations beside its count of running threads.
- A screen reader hears the current subagent's name under a new work line.
