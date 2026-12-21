---
"@namzu/desktop": patch
"@namzu/cli": patch
---

The live voice session now offers the service the `hangup` command, so the voice model can end the session when the person is done, for example after "that's all, thanks". The commands before it are answered first, then voice and screen sharing stop as with the stop button, and the control bar says the voice session ended. A hangup event from the service now also reads as an ordinary end, not a lost connection.
