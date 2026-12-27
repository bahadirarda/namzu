---
'@namzu/cli': minor
'@namzu/desktop': patch
---

While a reply runs, a message you sent into it can be taken back as long as the model has not read it: press Escape with the box empty and its words return to the box while the reply goes on. Press Escape again to stop the reply. The command line's engine gains `namzu/conversations/input/withdraw` for this; an app running an older engine stops the reply as before.
