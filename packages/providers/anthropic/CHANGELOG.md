# @namzu/anthropic

## 7.5.0

### Minor Changes

- ca41a3d: Loading a tool in the middle of a conversation no longer makes Claude re-read the system text and the history. On Anthropic's own endpoint, with Claude 4.5 and newer, the command line now declares the tools that load on request up front, held back from the model, and a load refers to the tool instead of adding it to the list. Other endpoints, gateways and other providers get the same requests as before. If the service refuses the form, the request is sent once more the old way.

  For SDK users: `ChatCompletionParams.deferredTools`, `ToolResult.revealNote`, `ToolMessage.revealNote` and `ToolMessage.toolReferences` are new and optional, and a driver that ignores them behaves as before. `AnthropicProvider` takes `deferredToolLoading`, off by default. `search_tools` results and labels read as before.

- ca41a3d: The terminal now shows a reply that is moving without printing anything: the token figure keeps rising while a tool call's arguments are written, and reasoning that is over or belonged to an abandoned attempt is no longer left on screen.

  `@namzu/openai` adds `CodexConfig.reasoningSummary: 'auto'`, which asks for a reasoning summary on a request with no effort and no `thinking` setting when the model's listing allows it; the CLI turns it on. A summary of several parts is now one reasoning block, closed when the reasoning item ends (it was closed after each part), with the parts separated by a blank line.

  `@namzu/anthropic` adds `eagerToolInputStreaming`, sent only to the vendor's own endpoint; the CLI turns it on.

  `@namzu/ollama` and `@namzu/http` (OpenAI dialect) now report a model's streamed reasoning (`message.thinking`, `delta.reasoning_content` or `delta.reasoning`) as reasoning instead of dropping it. A host that sets a reasoning cap will see it apply to these routes too.

### Patch Changes

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

- ca41a3d: Two texts of one reply no longer run together. Where a search, a tool call or a thought lay between
  them, or they came from two messages, they are now separate paragraphs, while the reply arrives, after
  it is reopened and when it is copied. No line is added where the sentence runs on or inside code.

## 7.4.1

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
