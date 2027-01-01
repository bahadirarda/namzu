# @namzu/anthropic

## 8.0.1

### Patch Changes

- 6c562df: A long conversation on Claude Opus 5.6 or Sonnet 5.6 whose system prompt, tools or earlier messages changed is no longer stopped by the refused thinking block. On the Claude API the request is sent once more asking the service to drop the blocks that no longer fit (beta `thinking-binding-controls-2026-08-01`), which keeps the rest, and later requests of that conversation ask the same. Nothing new is sent to a compatible endpoint or another address.

## 8.0.0

### Major Changes

- c097b75: The effort levels Anthropic's Models API lists for a model are now read. `listModels` rows carry `reasoningEffortLevels`, and once the list has been read the listed levels stand over the built-in table, both in what `reasoningEffortLevelsFor` answers and in which `effort` the provider accepts.

  Breaking: `AnthropicProvider.reasoningEffortLevelsFor` now returns `readonly ReasoningEffort[] | undefined`, where it always returned a list. It answers `undefined` for a `claude-` model this version has no entry for, until the list has been read; it answered an empty list there. Code that reads the answer as a list must handle `undefined` (`provider.reasoningEffortLevelsFor(model) ?? []` keeps the old meaning). `/effort` then asks the list and offers what it names, instead of offering nothing.

## 7.10.0

### Minor Changes

- ab52de9: A host that shows a reply's citations as a list of its own can say so with `webSearch: { mode: 'live', sourcesListedByHost: true }`. The Anthropic driver then leaves the list of cited addresses out of the reply's text. Without the flag nothing changes: the driver still adds them. A driver that returns no citations ignores it.

  A `Citation` now carries `answerOffset`, the place in the reply's text where the passage it supports begins, when the provider says which text it cites. The Anthropic driver sets it.

  When a reply goes to a model or provider other than the one that wrote it, or into a compaction summary, the cited addresses its text does not say are added to the copy that is sent, so the next model can still open them. Stored history is not changed.

  New, from `@namzu/sdk/reply-sources`: `withoutListedSources(text, addresses)` returns a reply without the `Sources:` block of bare addresses the Anthropic driver adds under it, when every one of them is in `addresses`; a list the reply wrote itself is left alone. `withCitedAddresses(text, addresses)` returns the text followed by those of the addresses it does not say, as that block.

## 7.9.0

### Minor Changes

- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.

## 7.8.0

### Minor Changes

- 7e97c0e: If the service refuses a request as invalid while it carries a web search call that still waits to run, the turn no longer fails. That one request is sent again without the call, and the call is left out for the rest of that conversation; the model may then search again. A warning goes to the log. Any other error is reported as before.

  `AnthropicConfig` takes an optional `logger` for the driver's warnings, and the CLI passes its own.

### Patch Changes

- 7e97c0e: A web search asked for in the same reply as another tool call now runs. The service runs such a search on the next request, and it was left out of that request, so the search never ran and the model asked for it again. Finished searches also stay in later requests when the reply's thinking text was left out or the reply wrote no text. The search's activity is reported once, under the step that asked for it. It is still left out, and the model may ask again, when you write during that step, when new project instructions arrive with its results, or when the turn is at its last step.

## 7.7.1

### Patch Changes

- 673c8c5: A conversation on a named account now uses that account wherever it is asked, and its key goes only to the address the account was saved with.

  - A fallback model saved with an account is asked with that account. A fallback whose account is missing or unreadable is left out and said so; the usual sign-in is never used in its place.
  - `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` configure the usual sign-in only. They no longer move a named account's key or add a second credential to its requests. A saved sign-in or key also stays on the vendor's address when `ANTHROPIC_BASE_URL` is set without a key or token of its own.
  - A Google account saved with its own address sends its key there, not to Google.
  - The model and provider menus open for a provider that only a named account serves, and picking a model keeps the account.
  - A provider on the usual sign-in stays on it when a fallback on the same provider is saved with an account, also after picking a model or naming the provider with `--provider`.
  - A saved model pick keeps the account the preferences file names, and does not write one chosen for this session with `/auth` or `--account`.
  - A typed API key, or a pick in the provider list, gets past a saved account that has been removed.
  - The log and `--debug-file` no longer keep the name of an account that has to be signed in again or cannot be used.

  `@namzu/anthropic` sends only the credential it is given: a client built with a key no longer adds `ANTHROPIC_AUTH_TOKEN` from the environment, and one built with a sign-in token no longer adds `ANTHROPIC_API_KEY`. A compatible endpoint (`compatibleEndpoint: true`) is unchanged.

## 7.7.0

### Minor Changes

- 5b6fc27: A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

  - **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
  - **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
  - **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

  Prices of newer models stay "not known": no model list states them.

## 7.6.0

### Minor Changes

- c917475: A subscription window read from a reply now says when the vendor warns about it: `ProviderLimitWindow` gains the optional `warning` and `surpassedThreshold` fields, and `@namzu/anthropic` fills them from the response headers.
- c917475: Claude Opus 5.6 (`claude-opus-5-6`) and Claude Sonnet 5.6 (`claude-sonnet-5-6`) now have list prices, so a turn on them reports its cost and works under a money limit, and both are in the offline model list. Fast mode is refused for Claude Opus 5.6 before the request is sent, because the direct API does not offer it; a later Opus is no longer assumed to have fast mode.

### Patch Changes

- c917475: A provider that answers that it is overloaded (status 529 or 503, or an `overloaded_error` inside a stream) is now classified as `overloaded` and not as a general server failure. A fallback chain therefore moves to the next model after the configured number of overloads in a row, where it used to wait out every retry first. `ProviderRequestError.kind` is still `server`; `providerCode` is `overloaded_error` for an overload reported inside a stream, also from the OpenAI and DeepSeek drivers and from the HTTP driver with error details turned off.
- c917475: The chunk that closes a tool call now also says what goes back with it: the thinking blocks finished so far (`replayState`), or that the call stands alone (`toolCallEnd.standsAlone`). A reply ended after that call can then be sent back as it stood.
- c917475: The provider's own web search is now offered for Claude model families numbered 6 and later, not only 4 and 5.
- c917475: A reply that the service could not make match the requested format (`stop_reason: "schema_enforcement_failed"`) now fails, with the provider code `schema_enforcement_failed`; before, it read as a finished answer. Its tool calls do not run, the request is not sent again by itself, and the tokens it spent are still counted in the turn's usage and cost. A fallback chain does not ask its next provider in its place.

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
