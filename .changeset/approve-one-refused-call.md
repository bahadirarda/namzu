---
'@namzu/sdk': minor
'@namzu/cli': minor
---

Approve one retry of a call auto mode refused.

`/approve`, or `/permissions denied`, now opens a searchable list of the calls auto mode refused in
this conversation. Picking one records your approval for one retry of exactly that call. The model is
told, and the check still judges the retry: a changed command, or the same one run from another
folder or launching a changed script, is judged without the approval, hard blocks stay, and
permission rules are not changed.

`@namzu/sdk` adds the optional `AutoReviewRequest.personApproved` and
`AutoReviewRequest.workingDirectory` fields, `ResumeContext.shellDirectory` and
`LaunchedScript.fingerprint`, for hosts that offer the same.
