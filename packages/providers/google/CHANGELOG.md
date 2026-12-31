# @namzu/google

## 2.2.1

### Patch Changes

- c097b75: A Gemini model the model list says does not think now lists an empty set of effort levels, so it reads as having no level to choose instead of as unknown.

## 2.2.0

### Minor Changes

- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.

## 2.1.0

### Minor Changes

- 673c8c5: `GoogleProvider` takes a `baseURL` for an API key that belongs to another address. An address with no path is read as that host's `/v1beta`. The Gemini CLI sign-in is not affected.

## 2.0.4

### Patch Changes

- c917475: A general Gemini model of generation 3 or later that this release does not list by name now offers the thinking levels `low` and `high`. A level is only sent when you choose one.

## 2.0.3

### Patch Changes

- ca41a3d: A request that could not connect at all (the name did not resolve, or no connection opened) no longer counts against a token budget, and is retried like any lost connection. Before, with a budget set, one failed connection stopped the reply as if spend were unknown. A connection that drops after the request was sent is counted as before.

  `ProviderRequestError` has a new `neverSent` mark for such a request, and `ProviderRequestErrorInit` a matching optional field for a custom driver that knows nothing was sent. A Google sign-in that cannot be renewed while offline is now reported as a lost connection rather than as refused credentials.

  The Zen and generic HTTP drivers keep the mark when they rewrite an error. A Microsoft 365 reply that has already sent a message is not sent again from the start when a later message of it cannot connect.

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

## 2.0.2

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The shipped licence file now names the holder in its copyright notice. No code changes.
