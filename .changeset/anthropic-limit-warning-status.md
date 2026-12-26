---
'@namzu/anthropic': minor
'@namzu/sdk': minor
---

A subscription window read from a reply now says when the vendor warns about it: `ProviderLimitWindow` gains the optional `warning` and `surpassedThreshold` fields, and `@namzu/anthropic` fills them from the response headers.
