---
'@namzu/http': minor
---

`HttpProvider` now answers its models' context window. `HttpConfig.contextWindow` states it: one number for every model behind the endpoint, or a number per model id. Without it the driver reads `GET <baseURL>/models` once (same credential, same redirect rule, five-second bound, a failure is never remembered or fatal) and takes the window from `context_length`, `context_window`, `max_model_len`, `max_input_tokens`, `top_provider.context_length` or `meta.n_ctx_train`. A host running a turn through this driver therefore sees one extra GET before its first chat request; nothing changes for a caller that talks to the driver directly.
