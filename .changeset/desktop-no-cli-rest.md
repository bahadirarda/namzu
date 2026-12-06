---
'@namzu/desktop': patch
'@namzu/cli': minor
---

Namzu Desktop no longer shows a terminal command to use the app. A held or unconfirmed scheduled task has Review and confirm, which shows what the task will run and confirms it; a signed-out outside engine has a Sign in button that opens its own sign-in in a terminal tab; New task, templates and Edit start a conversation with Namzu; an update Namzu cannot run says to update the program the way it was installed. The desktop host gains `namzu/schedule/confirm/review` and `namzu/schedule/confirm` (group `scheduleConfirm`), additive; the schedule job file may now record `desktop` as the surface that confirmed it. Messages the schedule actions return to Desktop no longer carry terminal commands. Nothing existing is removed.
