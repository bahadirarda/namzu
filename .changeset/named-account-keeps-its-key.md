---
"@namzu/cli": patch
"@namzu/anthropic": patch
---

A conversation on a named account now uses that account wherever it is asked, and its key goes only to the address the account was saved with.

- A fallback model saved with an account is asked with that account. A fallback whose account is missing or unreadable is left out and said so; the usual sign-in is never used in its place.
- `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` configure the usual sign-in only. They no longer move a named account's key or add a second credential to its requests. A saved sign-in or key also stays on the vendor's address when `ANTHROPIC_BASE_URL` is set without a key or token of its own.
- A Google account saved with its own address sends its key there, not to Google.
- The model and provider menus open for a provider that only a named account serves, and picking a model keeps the account.
- A provider on the usual sign-in stays on it when a fallback on the same provider is saved with an account, also after picking a model or naming the provider with `--provider`.
- A saved model pick keeps the account the preferences file names, and does not write one chosen for this session with `/auth` or `--account`.
- A typed API key, or a pick in the provider list, gets past a saved account that has been removed.
- The log and `--debug-file` no longer keep the name of an account that has to be signed in again or cannot be used.

`@namzu/anthropic` sends only the credential it is given: a client built with a key no longer adds `ANTHROPIC_AUTH_TOKEN` from the environment, and one built with a sign-in token no longer adds `ANTHROPIC_API_KEY`. A compatible endpoint (`compatibleEndpoint: true`) is unchanged.
