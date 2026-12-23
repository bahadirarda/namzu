---
'@namzu/sdk': minor
'@namzu/http': patch
'@namzu/openai': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A reply cut off by the connection is no longer sent again on its own when the service may already have started a web search in it, and a reply that is written again is no longer left looking doubled.

`@namzu/sdk` adds `replayRisk` (`'hosted_tool'` or `'shown_text'`) to `ProviderErrorInfo`, so to `turn_paused.providerError`: what the cut request had already done. A host that resumes paused turns by itself should not resume `hosted_tool`. `collectChatCompletion` now drops the failed attempt's text, reasoning and tool calls when a retry or a fallback starts the request over, and a fallback chain no longer moves on after a member has sent a finish reason.

`@namzu/http` now closes each tool call of the Anthropic dialect as soon as it is complete, so a call that arrived whole still runs when the connection drops right after it.

In the terminal, `exec --wait-for-provider`, scheduled runs and the desktop app, a turn cut after a web search was announced waits for you: "A web search may already have started, so Namzu did not ask again." When a reply you had partly read is written again, the earlier one is marked as dropped, and the desktop app clears the thinking of the abandoned attempt.

A turn cut this way is also no longer resent after compacting the conversation or lowering the reply limit when the request ran out of room. A tool call that was cut before any argument arrived is reported to the model as cut off instead of running with none. `@namzu/openai` ends a Responses reply at its closing event, so a connection that stays open no longer turns a whole answer into a cut one. `collectChatCompletion` adds up the usage of requests it started over. The `provider_retry` session update carries `resumed` when a paused turn is being resumed.

Reopening a conversation in the desktop app shows the cut reply, marked, and says why it was not sent again. `exec --wait-for-provider` no longer prints two tries of one answer joined together.
