---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

The desktop app's log now says why a reply failed, not only that it did: a short code such as `network`, `rate_limit`, `auth` or `server_error`, the service's HTTP status, and how often the engine had retried. A reply that a provider failure paused is logged too. The log still holds no message text, and nothing on screen changes.

`@namzu/sdk` adds an optional `stopDetail` (`code`, `status`, `retries`; type `AcpStopDetail`) to `AcpSessionPromptResult`, and to the `data` of a failed prompt's JSON-RPC error. A client that does not read it needs no change.
