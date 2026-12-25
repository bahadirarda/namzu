---
'@namzu/sdk': minor
---

An auto-compact size no longer drops the compaction limit a provider states for its model: the
smaller of the two starts the summary. `token_usage_updated` has a new optional field,
`providerCompactTokens`, sent when a provider stated such a limit.
