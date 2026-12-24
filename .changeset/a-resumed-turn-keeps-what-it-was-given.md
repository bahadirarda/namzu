---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A turn that is resumed, or that carries on a reply that was cut off, keeps what it had:

- Input guardrails see a message queued for the turn also when an approved tool call is waiting, and a failed read of the project instructions leaves the message queued and the call unrun.
- Time spent on a request that failed counts towards the time limit, a model without a price no longer stops a resumed turn under a cost limit, and the auto-continue and Stop-hook limits are not started again.
- A finished worker's result delivered before the provider paused the reply is still there after the resume.
- Stored attachments of a queued message and the text hooks added earlier reach the model.
- Resuming after a tool call no longer records a shortening of the conversation that did not happen.

A turn now records the approval policy it was begun under, as an ignorable `turn_approval_policy_recorded` record, exported as `TurnApprovalPolicyRecordedRecordSchema`. `TurnRecorder.trailingTurnContext` is new, `TurnRecorder.awaitRestored` also accepts `undefined`, and logs without the record read as before.
