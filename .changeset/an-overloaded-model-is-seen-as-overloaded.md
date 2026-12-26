---
'@namzu/sdk': patch
'@namzu/anthropic': patch
'@namzu/openai': patch
'@namzu/http': patch
'@namzu/deepseek': patch
---

A provider that answers that it is overloaded (status 529 or 503, or an `overloaded_error` inside a stream) is now classified as `overloaded` and not as a general server failure. A fallback chain therefore moves to the next model after the configured number of overloads in a row, where it used to wait out every retry first. `ProviderRequestError.kind` is still `server`; `providerCode` is `overloaded_error` for an overload reported inside a stream, also from the OpenAI and DeepSeek drivers and from the HTTP driver with error details turned off.
