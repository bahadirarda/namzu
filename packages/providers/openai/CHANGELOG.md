# @namzu/openai

## 7.3.1

### Patch Changes

- 6c562df: A web search run by an OpenAI or Codex model now asks the service which pages it used, so the opened
  step lists them as links and its line counts them. If the service refuses to be asked, the request
  is sent again without that and the search works as before.

## 7.3.0

### Minor Changes

- c097b75: A compatible endpoint whose model list names effort levels in a `reasoning` object (`supported_efforts`, `default_effort`, `mandatory`, `default_enabled`, the shape OpenRouter publishes) now has those levels on its `listModels` rows, so they can be chosen. The levels its list names are also what `reasoningEffortLevelsFor` answers once the list was read, so a level the model does not have is moved to the nearest one it does.

## 7.2.0

### Minor Changes

- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.

## 7.1.0

### Minor Changes

- 5b6fc27: A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

  - **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
  - **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
  - **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

  Prices of newer models stay "not known": no model list states them.

## 7.0.0

### Major Changes

- c917475: **Changed default:** with a ChatGPT sign-in, a GPT model is now asked for the answer length the account's model list gives for it (`text.verbosity`), which for most listed models is `low`. Replies, including the summaries that shorten a long conversation, are shorter than before. There is no setting for the old length.

  Nothing changes with an API key, on Chat Completions, or for a model whose list entry names no answer length or has not been read. A request that asks for a JSON answer keeps its format. If the service refuses the field, it is dropped for that account and model and the reply completes.

- c917475: **Changed default:** on a GPT model of OpenAI, with an API key or a ChatGPT sign-in, a long conversation is now compacted by the service itself, automatically and when you ask with `/compact`, instead of being replaced by a summary written from it. What stays is the service's own compacted state, what you wrote (the newest 64,000 tokens), and the loaded skills and files that are put back after any compaction. The model's earlier replies and tool results are no longer kept word for word beside it, so `keepRecentMessages` and `keepRecentTokens` do not apply to such a pass. The full history stays in the session log.

  - To keep the old behaviour, set `compaction.modelSummary: false`. Then no model is called to summarise, on OpenAI or elsewhere.
  - A summary is still written the old way when you give `/compact` instructions, when a `pre_compact` hook asks for something to be kept, when part of the conversation is chosen to be summarised, or when the service refuses the request.
  - The state can only be read by the sign-in that made it. Move the conversation to another provider or sign-in and it is sent a text summary of the working state instead.
  - Rewinding or branching to a message from before such a compaction brings the conversation back as it was before it.
  - Only models sent on the Responses API are compacted this way. A compatible endpoint and a model on Chat Completions behave as before.

  For SDK hosts: a provider offers this with the new optional `LLMProvider.compactsHistoryFor(params)`. It is then sent `ChatCompletionParams.compactHistory`, answers with `StreamChunk.compaction`, and receives the state back on the summary message as `SystemMessage.source.compaction` (the new `ServerCompaction` type). A provider that does not implement it is unaffected.

### Minor Changes

- c917475: A message sent while the model is thinking or writing can now end the reply after a tool call has been finished. Before, the message waited for the whole reply on these drivers.

  On the Responses route (a ChatGPT sign-in, and API-key models served through Responses) the chunk that closes a tool call now carries the reply's finished items (`replayState`), so the next request sends the call with the reasoning that led to it. A reply whose output limit or connection cut it after a finished call now keeps that reasoning too. Reasoning is also no longer left out of later requests when a model writes a call's arguments with its own spacing.

  On Chat Completions (`OpenAIProvider`), the HTTP, Bedrock and Ollama drivers, and DeepSeek replies that did no reasoning before the call, the closing chunk says the call stands alone (`toolCallEnd.standsAlone`).

- c917475: GPT replies start sooner on long conversations. With a ChatGPT sign-in or an OpenAI API key, the Responses route now keeps one WebSocket open per conversation and, when a request only adds to the last one, sends just what is new. Nothing has to be set.

  - It applies only to requests to `https://chatgpt.com/backend-api/codex` or `https://api.openai.com/v1` that name a conversation (`cacheKey`). Other base URLs, compatible servers, Chat Completions calls and Node 20 (which has no WebSocket) use HTTPS as before.
  - A provider's first such request goes over HTTPS. The socket is used only once an answer has come from that address itself, so a `fetch` that redirects or scripts requests keeps them all on HTTPS.
  - If the connection cannot be opened, or fails before a response has begun, the same request is sent over HTTPS. A response that breaks off after it has begun ends as an HTTPS one does, and the next request uses HTTPS.
  - A proxy or client certificate configured through Node's global dispatcher applies to the socket as it does to `fetch`. A network that cannot upgrade the connection costs one wait of up to 15 seconds, then HTTPS for five minutes.

- c917475: The ChatGPT sign-in driver now reads each model's tool mode from the model list and reports it through `resolveToolMode`. A host can use it to offer a program tool only to the models that ask for one.

### Patch Changes

- c917475: A provider that answers that it is overloaded (status 529 or 503, or an `overloaded_error` inside a stream) is now classified as `overloaded` and not as a general server failure. A fallback chain therefore moves to the next model after the configured number of overloads in a row, where it used to wait out every retry first. `ProviderRequestError.kind` is still `server`; `providerCode` is `overloaded_error` for an overload reported inside a stream, also from the OpenAI and DeepSeek drivers and from the HTTP driver with error details turned off.
- c917475: With a ChatGPT sign-in, picking Ultra now works. The service is sent the level the account's model list names for Ultra, or else the highest level the model lists below it (`max` where it has it), and Ultra is still what you see. Ultra does not turn hypermode on.

  A model whose list entry has a level Namzu does not know now offers all the levels it does know, instead of no effort menu at all.

- c917475: With an OpenAI API key, a general GPT model of generation 5.6 or later that this release does not list by name now offers reasoning levels (`low` to `max`). A level is only sent when you choose one. Variants such as `-pro`, `-chat` or `-audio`, compatible endpoints and models outside that name shape are unchanged.
- c917475: With a ChatGPT sign-in, a model that the service leaves off its model menu, but that you have selected, keeps its reasoning levels.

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
