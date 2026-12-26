---
'@namzu/sdk': minor
---

New `compaction.defaultSummaryWindow` option: `true` holds the summary of a window over 432,000 tokens to a 400,000-token size (summarising at 367,000) unless a `triggerThreshold` or `autoCompactWindowTokens` says otherwise. It is off by default, so an SDK host's behaviour does not change. `defaultSummaryWindowTokens(windowTokens)` returns that size for a meter.
