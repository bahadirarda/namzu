---
'@namzu/sdk': minor
'@namzu/openai': major
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** on a GPT model of OpenAI, with an API key or a ChatGPT sign-in, a long conversation is now compacted by the service itself, automatically and when you ask with `/compact`, instead of being replaced by a summary written from it. What stays is the service's own compacted state, what you wrote (the newest 64,000 tokens), and the loaded skills and files that are put back after any compaction. The model's earlier replies and tool results are no longer kept word for word beside it, so `keepRecentMessages` and `keepRecentTokens` do not apply to such a pass. The full history stays in the session log.

- To keep the old behaviour, set `compaction.modelSummary: false`. Then no model is called to summarise, on OpenAI or elsewhere.
- A summary is still written the old way when you give `/compact` instructions, when a `pre_compact` hook asks for something to be kept, when part of the conversation is chosen to be summarised, or when the service refuses the request.
- The state can only be read by the sign-in that made it. Move the conversation to another provider or sign-in and it is sent a text summary of the working state instead.
- Rewinding or branching to a message from before such a compaction brings the conversation back as it was before it.
- Only models sent on the Responses API are compacted this way. A compatible endpoint and a model on Chat Completions behave as before.

For SDK hosts: a provider offers this with the new optional `LLMProvider.compactsHistoryFor(params)`. It is then sent `ChatCompletionParams.compactHistory`, answers with `StreamChunk.compaction`, and receives the state back on the summary message as `SystemMessage.source.compaction` (the new `ServerCompaction` type). A provider that does not implement it is unaffected.
