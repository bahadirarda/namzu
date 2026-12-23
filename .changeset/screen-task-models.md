---
"@namzu/cli": major
"@namzu/desktop": patch
---

**What breaks:** with computer use turned on and `computerUse.model` not set, screen tasks now run in `decision` mode when you have connected a decision model, or are chatting on a recognized paid ChatGPT plan and have not turned the decision service off or declined it. Before, the conversation model handled every screen task.

**To keep the old way:** set `computerUse.model` to `same` (`namzu config set computerUse.model same`). A model you had already chosen is still used, with one exception: `decision` is now the name of the mode, so write a model with that id as `provider/decision`.

In `decision` mode a decision model is given the task's goal and how to tell it is done, and picks which of two models runs the screen steps: a fast one for clearly routine tasks, a stronger one for the rest. Choose both under Computer use in Settings. Nothing is sent to the decision model when there is no separate fast model to use, or when the task's description is over 1,500 characters; the stronger model then runs the task. The one picked sees your screenshots, and Namzu asks before sending them to a different provider. An older Namzu sharing the same home reads a saved `decision` as a model name and, when the service refuses it, says so and uses the conversation model.

Namzu Desktop now shows a floating indicator for both direct and delegated screen tasks. It shows the app and a short status, keeps Stop within reach and expands for approval. The status omits typed text and the full task description.

Start a screen task from the message box. In Settings under Capabilities and Computer use, turn on “Show short replies on screen” to see a brief answer near the pointer. This is off by default because others can see the answer over your apps.
