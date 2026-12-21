---
"@namzu/desktop": patch
"@namzu/cli": patch
---

A live voice session now answers each text command the way the live session answers each of its commands, so the model knows what was done.

When the task a command started is verified, opens its app, sends its click or types its text, the command is answered as succeeded. When the host refused it before any input went out, it is answered as failed with a short reason. A route of steps is answered once, when it completes. A command whose effect is unknown, because the task was cancelled, failed partway or could not be verified, still gets no answer, so it never invites a repeat.

The model's instructions say the same: never resend a command that succeeded, take another way once after a failure, and check the current picture before repeating a command that got no answer.
