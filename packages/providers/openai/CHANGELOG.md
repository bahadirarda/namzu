# @namzu/openai

## 6.0.0

### Major Changes

- ca41a3d: **Changed default:** Chat Completions requests to OpenAI's own endpoint now carry the conversation's cache key as `prompt_cache_key`, as the Responses requests already did, which may let follow-ups use the prompt cache more often. To send what was sent before, set the new `promptCacheKey: false` on the provider.

  Compatible endpoints are sent the same fields as before; set `promptCacheKey: true` to send the key to one.

### Minor Changes

- ca41a3d: The terminal now shows a reply that is moving without printing anything: the token figure keeps rising while a tool call's arguments are written, and reasoning that is over or belonged to an abandoned attempt is no longer left on screen.

  `@namzu/openai` adds `CodexConfig.reasoningSummary: 'auto'`, which asks for a reasoning summary on a request with no effort and no `thinking` setting when the model's listing allows it; the CLI turns it on. A summary of several parts is now one reasoning block, closed when the reasoning item ends (it was closed after each part), with the parts separated by a blank line.

  `@namzu/anthropic` adds `eagerToolInputStreaming`, sent only to the vendor's own endpoint; the CLI turns it on.

  `@namzu/ollama` and `@namzu/http` (OpenAI dialect) now report a model's streamed reasoning (`message.thinking`, `delta.reasoning_content` or `delta.reasoning`) as reasoning instead of dropping it. A host that sets a reasoning cap will see it apply to these routes too.

### Patch Changes

- ca41a3d: A reply cut off by the connection is no longer sent again on its own when the service may already have started a web search in it. In the terminal, `exec --wait-for-provider`, scheduled runs and the desktop app the turn waits for you and says why. A reply that is written again is no longer left looking doubled, and a tool call cut before its arguments arrived is reported as cut off instead of running with none.

  For SDK users: `ProviderErrorInfo` adds `replayRisk` (`'hosted_tool'` or `'shown_text'`), so a host that resumes paused turns by itself should not resume `hosted_tool`. `collectChatCompletion` drops a failed attempt's text, reasoning and tool calls when it starts over, and adds up the usage. A fallback chain no longer moves on after a finish reason. The `provider_retry` update carries `resumed`. `@namzu/http` closes each Anthropic-dialect tool call as soon as it is complete, and `@namzu/openai` ends a Responses reply at its closing event.

- ca41a3d: With OpenAI's Responses models (a ChatGPT sign-in, or an API key on a model served through Responses), a reply now reports that the model is thinking when the service announces the reasoning item, not only when readable summary text starts. Where the service announces it late or not at all, nothing changes. No extra summary is asked for.

  `StreamChunk.delta.reasoning` gains `transient?: true`: a sign that a thought has begun, with nothing to keep yet. The runtime and `collectChatCompletion` leave such a block out of the assistant message unless text, a signature or encrypted data follows. Code of your own that reads `chatStream` and keeps every reasoning block should do the same.

  Two things follow from the sign arriving. A request that fails after it, with nothing else streamed, is retried or moved to the next provider as before, but the notice now says `restart: true`. And the terminal shows its `thinking…` row for these models while they think without a summary.

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

- ca41a3d: Two texts of one reply no longer run together. Where a search, a tool call or a thought lay between
  them, or they came from two messages, they are now separate paragraphs, while the reply arrives, after
  it is reopened and when it is copied. No line is added where the sentence runs on or inside code.

## 5.0.4

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
