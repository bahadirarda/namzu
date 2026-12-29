---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

In a desktop conversation, a reply that loses the network now waits for it and goes on where it was, as in the terminal, and its line reads "Waiting for the network". It stopped after about three minutes, and stopping ended the background agents still waiting beside it, shown as cancelled. Stop ends the wait at once. A model server on this computer or the local network, and a conversation with a fallback provider, keep their counted tries.

The protocol's `provider_retry` update has a new optional field, `waiting`, set to `"connection"` for a try that is waiting for the network, and those tries are no longer counted in a failed reply's `stopDetail.retries`.
