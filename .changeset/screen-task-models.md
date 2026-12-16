---
"@namzu/cli": major
"@namzu/desktop": patch
---

When Computer use is enabled, an unset `computerUse.model` now defaults to `decision` if you have connected a decision model or are chatting on a recognized paid ChatGPT plan. Previously the conversation model handled every screen task. Set `computerUse.model` to `same` to keep that behavior. Existing explicit choices still take precedence.

Decision sends the task goal and completion condition to the selected decision service. The fast model handles clearly routine tasks and the reasoning model handles the rest. Choose each model under Computer use in Settings. The selected operator can see screenshots, and Namzu asks before sharing them with a different provider.
