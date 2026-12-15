---
'@namzu/decision': minor
---

A decision model can now run on your own computer. Pass `{ provider: 'local', url, model }` to `createDecisionModel` and every question (yes/no, choice, score) is answered by a model behind a local server that speaks `/v1/chat/completions` (Ollama, LM Studio, llama.cpp, vLLM), with nothing sent to a hosted service. The reply is held to a JSON schema, the probability comes from the model's own token probabilities, and a server that returns none gives a fixed cautious probability with `calibrated: false` on the answer. A late, refused or malformed answer fails like the other drivers, so callers keep their own rule. `LocalDecisionModel.warm()` loads the model before the first real question. Existing drivers and answers are unchanged.
