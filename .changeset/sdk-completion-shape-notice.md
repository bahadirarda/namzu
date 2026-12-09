---
"@namzu/sdk": minor
---

`CompletionInbox` has a new `shapeNotice(taskId, shaper)` and `noticeOf`, and `formatCompletionNotification` takes a `noticeOf` option. A host can tell the model a completion as its own sentence instead of "a task you launched has finished", or tell it nothing when the result already arrived another way. Tasks with no shaper are told exactly as before.
