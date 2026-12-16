---
'@namzu/decision': minor
---

Add an `openai` decision provider for the OpenAI Decisions API (`POST /v1/decisions`, authorised with an OpenAI API key). Configure it with `createDecisionModel({ provider: 'openai', apiKey, model? })`. Yes/no, choice and score questions go out as `predicate`, `choice` and `score` questions and come back matched by name, with real probabilities when the service sends them and `calibrated: false` when it does not. A list of questions is split into requests of at most 400. The model id defaults to `gpt-6-luna`; a 404 that names the model is retried once with `gpt-5.6-luna`. Nothing changes for the existing providers.
