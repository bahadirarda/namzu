# @namzu/deepseek

## 2.7.0

### Minor Changes

- c097b75: `listModels` rows now carry the effort levels and default the DeepSeek models endpoint names for a model (`reasoningEffortLevels`, `reasoningEffortDefault`), and `reasoningEffortLevelsFor` answers from that list as soon as it was read, not only after a request.

## 2.6.0

### Minor Changes

- c917475: A message sent while the model is thinking or writing can now end the reply after a tool call has been finished. Before, the message waited for the whole reply on these drivers.

  On the Responses route (a ChatGPT sign-in, and API-key models served through Responses) the chunk that closes a tool call now carries the reply's finished items (`replayState`), so the next request sends the call with the reasoning that led to it. A reply whose output limit or connection cut it after a finished call now keeps that reasoning too. Reasoning is also no longer left out of later requests when a model writes a call's arguments with its own spacing.

  On Chat Completions (`OpenAIProvider`), the HTTP, Bedrock and Ollama drivers, and DeepSeek replies that did no reasoning before the call, the closing chunk says the call stands alone (`toolCallEnd.standsAlone`).

### Patch Changes

- c917475: A provider that answers that it is overloaded (status 529 or 503, or an `overloaded_error` inside a stream) is now classified as `overloaded` and not as a general server failure. A fallback chain therefore moves to the next model after the configured number of overloads in a row, where it used to wait out every retry first. `ProviderRequestError.kind` is still `server`; `providerCode` is `overloaded_error` for an overload reported inside a stream, also from the OpenAI and DeepSeek drivers and from the HTTP driver with error details turned off.

## 2.5.8

### Patch Changes

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

## 2.5.7

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The shipped licence file now names the holder in its copyright notice. No code changes.
