---
"@namzu/openai": major
---

**Changed default:** Chat Completions requests to OpenAI's own endpoint now carry the conversation's cache key as `prompt_cache_key`, as the Responses requests already did, which may let follow-ups use the prompt cache more often. To send what was sent before, set the new `promptCacheKey: false` on the provider.

Compatible endpoints are sent the same fields as before; set `promptCacheKey: true` to send the key to one.
