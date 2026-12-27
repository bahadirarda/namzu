---
'@namzu/cli': minor
'@namzu/sdk': minor
'@namzu/desktop': patch
---

A scheduled task made in a conversation of the app can go on there. Ask for it when the task is made, or turn off "Start each run in a new conversation" in its edit form: each run is then a new turn in that conversation, with its history, under the task's own permissions. A new conversation for each run stays the default.

A run waits while the conversation is replying or waiting for you. Archiving the conversation pauses the task. The conversation's details list the task with its next run.

Such a task is saved in a newer job format: an older background scheduler on the same machine leaves it alone instead of running it somewhere else. Update it to run the task.

For SDK hosts: `ScheduleToolHost.conversationRuns` offers the choice to the schedule tool, and the job draft and changes carry `newConversationEachRun`. A host without it sees the tool unchanged.
