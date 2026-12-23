---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
"@namzu/zen": patch
"@namzu/google": patch
"@namzu/http": patch
---

A request that could not connect at all (the name did not resolve, or no connection opened) no longer counts against a token budget, and is retried like any lost connection. Before, with a budget set, one failed connection stopped the reply as if spend were unknown. A connection that drops after the request was sent is counted as before.

`ProviderRequestError` has a new `neverSent` mark for such a request, and `ProviderRequestErrorInit` a matching optional field for a custom driver that knows nothing was sent. A Google sign-in that cannot be renewed while offline is now reported as a lost connection rather than as refused credentials.

The Zen and generic HTTP drivers keep the mark when they rewrite an error. A Microsoft 365 reply that has already sent a message is not sent again from the start when a later message of it cannot connect.
