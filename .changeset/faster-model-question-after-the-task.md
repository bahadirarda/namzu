---
"@namzu/cli": patch
"@namzu/desktop": patch
---

When Namzu has a faster model to suggest for screen steps, a screen task no longer waits for your answer: it runs at once on the model already set, and the question comes after it. Nothing changes without your yes. In `decision` mode there is no question, because the model is picked for each task.
