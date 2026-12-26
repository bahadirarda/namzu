---
'@namzu/sdk': patch
---

After a provider fallback, the context window, the point at which the conversation is summarised and the reported usage now follow the model that serves, as its driver states it or as the model table has it. They kept the first model's figures, so a move to a smaller model was only noticed when the provider refused the prompt. A window the host sets (`compaction.contextWindowTokens`) still wins.
