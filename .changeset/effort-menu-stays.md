---
'@namzu/cli': patch
---

`/effort` no longer says that a model has no reasoning levels when Namzu simply could not learn them.

- The list the provider last answered with is kept (in `model-listings.json`, per account and endpoint, without keys) and used while a new one is late or has failed, so the levels are there right after start, after switching models and on a resumed conversation.
- When the levels are not known, Namzu says whether they are still loading, could not be read, or are not stated by the provider, and asks again. A saved level or `--effort` waits and is applied once the levels are known.
- A fallback model whose levels are unknown no longer removes the menu of the model you chose. It is sent no level it does not name.
- A delegated agent with a chosen effort no longer fails because the model list was slow.
- Where the levels are read from a model's name and not stated by the provider, the Overview's first reply no longer picks a low effort by itself.
- A kept list is filed under the server `OPENAI_BASE_URL` points at.
- A level chosen from a kept list is dropped, and said so, if the provider's newer answer no longer has it.
