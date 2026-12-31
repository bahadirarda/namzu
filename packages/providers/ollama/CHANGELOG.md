# @namzu/ollama

## 2.7.0

### Minor Changes

- c097b75: Ollama models that state their thinking levels can now be given one. The server names them in its model information, and until now the provider refused every `effort` while `/effort` and the app's effort menu said the provider does not say which levels the model takes.

  `effort` is sent as `think`, `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` answer once the model's information was read, and `listModels` rows for the configured model carry the levels. `none` is offered where the model lets thinking be switched off. A level the model does not list is sent as the nearest one it does. A model whose server states no thinking levels still refuses `effort`.

## 2.6.0

### Minor Changes

- c917475: A message sent while the model is thinking or writing can now end the reply after a tool call has been finished. Before, the message waited for the whole reply on these drivers.

  On the Responses route (a ChatGPT sign-in, and API-key models served through Responses) the chunk that closes a tool call now carries the reply's finished items (`replayState`), so the next request sends the call with the reasoning that led to it. A reply whose output limit or connection cut it after a finished call now keeps that reasoning too. Reasoning is also no longer left out of later requests when a model writes a call's arguments with its own spacing.

  On Chat Completions (`OpenAIProvider`), the HTTP, Bedrock and Ollama drivers, and DeepSeek replies that did no reasoning before the call, the closing chunk says the call stands alone (`toolCallEnd.standsAlone`).

## 2.5.0

### Minor Changes

- ca41a3d: Choose compatible local transcription models, voices and screen models in the model library. A task typed or spoken in the Computer Use bar can go straight to the screen model you chose when it is from the same provider as the conversation's model. Ollama clients can opt into tool calls with `enableTools`. Existing clients keep their previous behavior.

### Patch Changes

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

- ca41a3d: The terminal now shows a reply that is moving without printing anything: the token figure keeps rising while a tool call's arguments are written, and reasoning that is over or belonged to an abandoned attempt is no longer left on screen.

  `@namzu/openai` adds `CodexConfig.reasoningSummary: 'auto'`, which asks for a reasoning summary on a request with no effort and no `thinking` setting when the model's listing allows it; the CLI turns it on. A summary of several parts is now one reasoning block, closed when the reasoning item ends (it was closed after each part), with the parts separated by a blank line.

  `@namzu/anthropic` adds `eagerToolInputStreaming`, sent only to the vendor's own endpoint; the CLI turns it on.

  `@namzu/ollama` and `@namzu/http` (OpenAI dialect) now report a model's streamed reasoning (`message.thinking`, `delta.reasoning_content` or `delta.reasoning`) as reasoning instead of dropping it. A host that sets a reasoning cap will see it apply to these routes too.

## 2.4.2

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
