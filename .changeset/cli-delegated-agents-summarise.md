---
'@namzu/cli': major
---

**Changed default:** a delegated agent is now summarised like the conversation that started it, when nothing is configured too: near its model's own limit, or at the default size on a very large window. Before, it had no summarising settings at all unless `compaction.autoCompact`, `compaction.autoCompactPercent` or `compaction.autoCompactWindowTokens` was set, so a long delegated task ended in an error when its history outgrew the model. To stop summarising ahead of the limit, set `compaction.autoCompact: false`; this applies to the conversation too, and a request the provider refuses as too long is still summarised and tried again. No setting leaves delegated agents alone unsummarised.
