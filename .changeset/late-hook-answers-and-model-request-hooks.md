---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A hook that runs in the background (`async: true`) can now tell the model something: what it returns as `additionalContext` (or prints, on the events where plain output is context) goes with the next request of the running turn, or with your next message if the turn is over. It still cannot block anything. Hooks can also run when a reply is stopped (`turn_interrupt`, or `Interrupt`) and before and after each request to the model (`pre_llm_call` / `PreModelRequest`, `post_llm_call` / `PostModelRequest`). These three only report: their answer changes nothing. They receive `model`, and the request events also `iteration`; after a request the input has `status` (`completed`, `failed` or `cancelled`), `error` for a failed one and `token_usage` for a completed one. A stop waits at most one second for an interrupt hook, or its `timeoutMs` up to three. A headless run ended by a signal leaves without running it.

For code that embeds the engine: `PluginHookContext` gains `model`, `requestStatus` and `addContextLater`, a `post_llm_call` hook definition may set `failedRequests: true` to also hear of requests that failed or were cancelled, and `PluginLifecycleManager` gains `addLateHookContext` and `takeLateHookContext`. A stop sent with the agent protocol's `session/cancel` now runs `turn_interrupt` hooks, as a stop in the terminal does.
