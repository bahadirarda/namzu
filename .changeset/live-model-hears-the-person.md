---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

In a live voice session with Full access, the voice model now learns that you used the computer. When you press a key, click or scroll, what it had planned is not sent, held keys are let go and earlier screen pictures no longer count. Once you stop, it is told once, with the times, and goes on from a new picture. Moving the mouse alone does none of this. A task you end with Escape is now answered as interrupted, so the model knows it did not finish.

`SubprocessComputerUseHost.liveEscapes` takes an optional second argument that receives `LivePersonActivity`, a new exported type: how many keys, buttons and wheel steps the person has used, how long ago the last one was and whether one is under way. No key is named and no window is read. The CLI adds it to the `namzu/computer/live-escapes` reply as `person`.
