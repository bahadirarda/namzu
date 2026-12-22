---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Cancelling the confirmation of a task you just made no longer deletes it when it was confirmed or changed somewhere else in the meantime, such as in a terminal. The task is kept and the app says so. `namzu/schedule/delete` accepts `unconfirmed: true`, which removes a task only while it is as it was created; an older engine refuses the request and keeps the task.
