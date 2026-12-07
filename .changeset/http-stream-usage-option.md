---
"@namzu/http": minor
---

New `streamUsage` option on `HttpConfig`, default `true` (nothing changes). Set it to `false` for an OpenAI-dialect endpoint that refuses fields it does not know, such as `stream_options`: streamed requests then leave `stream_options` out, and usage is read from a final chunk when the server sends one, otherwise none is reported.
