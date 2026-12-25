---
'@namzu/sdk': minor
'@namzu/cli': patch
---

`createEvidenceRecallStep` has a new option, `onlyAfterLoss`: it searches the conversation's history only once something has left the context. The default is unchanged. The CLI turns it on, so a follow-up in an intact conversation no longer waits for a second model call that planned a search for what the model was already holding.
