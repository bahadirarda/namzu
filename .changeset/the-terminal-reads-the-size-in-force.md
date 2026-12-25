---
'@namzu/sdk': minor
'@namzu/cli': patch
---

The terminal's footer and `/context` follow the trigger in force: the size picked for the model,
`autoCompactPercent`, the provider's own limit, the switch, and a change by `/autocompact` before the
next reply. The idle summary no longer runs below a size picked for the model. `analyzeContextUsage()`
takes an optional `bufferTokens` for a host that knows where summarising starts.
