---
'@namzu/sdk': minor
---

Read-only tool calls that need no question now start while the model's reply is still streaming, so a reply of several reads no longer waits for its last word before the first read begins. Results still reach the model in the order the calls were written. Only a leading run of calls starts early: a write, a shell line that changes state (`cd`, `export`, an assignment), a repeated call id, a call that needs approval, or a turn in `plan` or `strict` mode closes the run, and everything after it goes through the review as before. A call whose reply is retried, refused or changed is stopped and answered by the batch. A host that must not see a read begin before the reply ends sets `QueryParams.streamingToolStart: false`. A `pre_tool_use` hook for a read now fires once, as the call's block closes, and a reply that is then refused for a duplicate id can have run that read's hook; nothing from it reaches the model.
