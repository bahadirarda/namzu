---
"@namzu/openai": minor
---

Chat Completions requests to OpenAI's own endpoint now carry the conversation's cache key as `prompt_cache_key`, as the Responses requests already did, which may let follow-ups use the prompt cache more often. Compatible endpoints are sent the same fields as before; set the new `promptCacheKey: true` on the provider to send the key to one, or `false` to never send it on Chat Completions.
