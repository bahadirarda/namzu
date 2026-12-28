---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A development server started from `.namzu/launch.json` no longer runs on after its conversation is left. When the conversation has been off screen for half an hour, is not replying and waits for nothing, and no other conversation on the same folder was in use in that time, Namzu stops it, which also lets the project's engine sleep. Looking at its page again starts it on the same port without a new question, provided the entry still reads the same, the folder is trusted and the permission settings do not now deny it, ask about it by a rule of yours or stand at plan mode, and either you said yes to it when it started or the current mode asks about nothing; otherwise it shows as stopped, with Restart. The model is told with its next message. Other background commands are not touched, and they keep the servers beside them running.

The CLI's host gains `namzu/dev-servers/rest` and `namzu/dev-servers/wake` for this.
