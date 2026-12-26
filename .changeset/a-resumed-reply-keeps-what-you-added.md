---
'@namzu/sdk': minor
---

A reply that is resumed from a saved step now keeps what was said to it after that step, such as a correction you typed while a tool was running, or a notice that reached it. Before, going on from the step (Retry in the app, `exec --resume`) dropped them and the model carried on as if they had never been sent. They are kept even when the resumed reply is itself cut off and resumed again. Going back to an earlier step on purpose still leaves what came after it behind. `TurnRecorder` has two new methods for this, `recordedSince` and `restoreRecorded`.
