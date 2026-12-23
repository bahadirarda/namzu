---
'@namzu/cli': patch
---

The output of a `!` command that waits for your next message is sent only once its saved record has been taken, so a file held open by another program does not make it go twice. If the conversation was continued without it, by an older version or the desktop app, it is no longer attached to a later message: Namzu says so and keeps it in the conversation's folder.
