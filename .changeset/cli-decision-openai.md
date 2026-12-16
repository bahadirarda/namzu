---
'@namzu/cli': minor
---

Connect a decision model through your OpenAI API key. The connect flow lists "OpenAI (your API key)" under "Through an API"; it reuses the key from `OPENAI_API_KEY` or the one already saved for the openai provider and asks for one only when there is none. A ChatGPT plan sign-in is never used. In config: `decision: { provider: openai, model?, apiKeyEnv?, timeoutMs? }`. Existing decision blocks are unchanged.
