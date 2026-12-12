---
'@namzu/cli': minor
---

`namzu/conversations/delete` now deletes any idle root conversation, archived or not; it used to accept only an archived one. A caller that relied on the refusal of a conversation that is not archived now sees it deleted, so check before you send. It still refuses, in words, a conversation that is still working ("Stop it first, then delete it"), a sub-agent conversation, a Pal's conversation and one that a scheduled task returns its results to (change or remove the task first). It removes the journal and the conversation's own sub-agent folder, nothing else.
