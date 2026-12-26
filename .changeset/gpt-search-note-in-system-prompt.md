---
'@namzu/cli': patch
---

On OpenAI models with hosted web search on, the note telling the model to use it is now part of the system prompt instead of being added after the history on every step. Over OpenAI's lasting connection this is what lets each step send only what is new; before, every step sent the whole conversation again.
