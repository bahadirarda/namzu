---
'@namzu/openai': major
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** with a ChatGPT sign-in, a GPT model is now asked for the answer length the account's model list gives for it (`text.verbosity`), which for most listed models is `low`. Replies, including the summaries that shorten a long conversation, are shorter than before. There is no setting for the old length.

Nothing changes with an API key, on Chat Completions, or for a model whose list entry names no answer length or has not been read. A request that asks for a JSON answer keeps its format. If the service refuses the field, it is dropped for that account and model and the reply completes.
