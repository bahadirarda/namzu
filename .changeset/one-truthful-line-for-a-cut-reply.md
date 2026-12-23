---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

A reply cut off by the network is explained once, also when a tool run by the AI service was in progress, and a retry that succeeds no longer credits the model that refused the earlier attempt. `ProviderErrorInfo` adds the optional `textShown`.
