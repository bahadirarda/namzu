---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

In the terminal, a reply that cannot reach its provider now waits for the network instead of using up its ten tries: the working line reads "Waiting for the network", Esc stops it, and the reply goes on by itself within 30 seconds of the connection returning. `namzu exec` waits the same way inside its `--wait-for-provider` budget. A model server on your own computer or network, and a chain with fallback providers, keep the counted tries, and the desktop app is unchanged.

The engine has a new optional setting, `retry.connectionWait` (`{ maxDelayMs, maxElapsedMs? }`, type `ProviderConnectionWait`): a request that never left the computer is waited for rather than counted, and its `provider_retry` event carries `waiting: 'connection'`. Without the setting nothing changes.
