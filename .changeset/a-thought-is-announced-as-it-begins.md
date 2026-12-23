---
'@namzu/sdk': minor
'@namzu/openai': patch
---

With OpenAI's Responses models (a ChatGPT sign-in, or an API key on a model served through Responses), a reply now reports that the model is thinking when the service announces the reasoning item, not only when readable summary text starts. Where the service announces it late or not at all, nothing changes. No extra summary is asked for.

`StreamChunk.delta.reasoning` gains `transient?: true`: a sign that a thought has begun, with nothing to keep yet. The runtime and `collectChatCompletion` leave such a block out of the assistant message unless text, a signature or encrypted data follows. Code of your own that reads `chatStream` and keeps every reasoning block should do the same.

Two things follow from the sign arriving. A request that fails after it, with nothing else streamed, is retried or moved to the next provider as before, but the notice now says `restart: true`. And the terminal shows its `thinking…` row for these models while they think without a summary.
