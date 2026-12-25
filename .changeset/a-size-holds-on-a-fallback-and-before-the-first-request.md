---
'@namzu/sdk': minor
---

A size set with `autoCompactWindowTokens` now holds for the first request of a turn too: the turn
starts from the provider's last count of the history, read from the session log, so a conversation
already past the size is summarised before it is sent again. `compactionConfigForModel` is also asked
about the member a fallback chain moved to, and receives it as a second argument. A new optional
`compactionConfig.settingsKey` is said back on each usage event as `settingsKey`. `ServingMember` is
exported.
