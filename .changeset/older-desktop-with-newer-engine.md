---
'@namzu/cli': patch
---

Fixes what Namzu Desktop 0.8.105 meets when it runs a newer engine.

- Trusting a folder approves the hooks and tool servers its files declare at that moment, skill and agent hooks included, so a safety hook runs from the first message. Entries you turned off stay off. If its settings cannot be read or the approval cannot be saved, the folder is not left trusted without them: fix what is wrong and trust it again. A settings file that cannot be read is named.
- A scheduled run that waits for you no longer shows a "Continue without this reply" button that the engine refuses. The conversation says the reply is waiting for a decision; answer it in the terminal or update the app.
- "Commit changes" fills the message box with a message written by the small model again, or a plain one when no model answers.
