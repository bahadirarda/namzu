---
"@namzu/cli": patch
---

The two computer-use setup prompts now take fair turns. The "Computer use steps run faster on <model>" suggestion keeps its own answer (Yes, Not now, Don't ask again; Not now asks again after a day, Esc counts as Not now) and is never asked once `computerUse.model` is set. When both prompts are due in one session, the decision-model offer comes first and the suggestion waits for a later session, so the decision offer is no longer shut out.
