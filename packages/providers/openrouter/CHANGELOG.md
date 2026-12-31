# @namzu/openrouter

## 4.1.0

### Minor Changes

- c097b75: Reasoning levels that OpenRouter lists for a model are now offered. Until now `/effort`, `--effort` and the app's effort menu said the provider does not say which levels a model takes, although its model list names them.

  `listModels` rows carry `reasoningEffortLevels` and `reasoningEffortDefault`, and the provider answers `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` once the list has been read. A model that cannot switch reasoning off is not offered `none`; a model whose reasoning is off unless asked for has `none` as its default. A model the list describes as having no effort choice answers with an empty list.

  A level the model does not list is now sent as the nearest listed level below it (or the lowest one when none is below), where it used to be sent as given.

## 4.0.5

### Patch Changes

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

## 4.0.4

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
