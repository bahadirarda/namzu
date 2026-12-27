---
'@namzu/openai': minor
'@namzu/anthropic': minor
'@namzu/cli': minor
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

- **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
- **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
- **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

Prices of newer models stay "not known": no model list states them.
