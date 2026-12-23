---
"@namzu/cli": major
"@namzu/desktop": patch
---

**What breaks:** with computer use turned on and `computerUse.model` not set, screen steps now run in `decision` mode when you have connected a decision model or are chatting on a recognized paid ChatGPT plan. Before, the conversation model handled every screen task.

**To keep the old way:** set `computerUse.model` to `same` (`namzu config set computerUse.model same`). A model you had already chosen is still used.

In decision mode the decision service gets the task goal and completion condition. The fast model handles clearly routine tasks and the reasoning model handles the rest. Choose each model under Computer use in Settings. The selected operator can see screenshots, and Namzu asks before sharing them with a different provider. An older Namzu sharing the same home reads a saved `decision` as a model name; when the service refuses that name, it says so and runs the screen steps on the conversation model.

Namzu Desktop now shows a floating indicator for both direct and delegated screen tasks. It shows the app and a short status, keeps Stop within reach and expands for approval. The status omits typed text and the full task description.

Start a screen task from the composer. In Settings under Capabilities and Computer use, turn on “Show short replies on screen” to see a brief answer near the pointer. This is off by default because others can see the answer over your apps.
