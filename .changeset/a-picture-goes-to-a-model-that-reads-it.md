---
'@namzu/cli': patch
---

With the model set to `auto`, a message that carries your picture no longer goes to a model that cannot read pictures while another one you have can. Before, when the automatic choice fell back to the default model, or could not be made at all, a text-only default or conversation model received the message without the picture. Now the conversation's model or another configured one that reads pictures takes it; when none does, nothing changes.
