---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A background command or monitor that was still running when Namzu closed, or when its process died, is now named in one line when the conversation is opened again, and the model is told about it with your next message so it checks before assuming the command finished. Nothing is started again. After a crash, its row no longer reads as still running. For hosts that speak to the engine: an app that offers the workflows capability is sent `namzu/jobs/cut` with the names.
