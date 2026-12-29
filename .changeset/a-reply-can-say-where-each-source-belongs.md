---
'@namzu/sdk': minor
'@namzu/anthropic': minor
---

A host that shows a reply's citations as a list of its own can say so with `webSearch: { mode: 'live', sourcesListedByHost: true }`. The Anthropic driver then leaves the list of cited addresses out of the reply's text. Without the flag nothing changes: the driver still adds them. A driver that returns no citations ignores it.

A `Citation` now carries `answerOffset`, the place in the reply's text where the passage it supports begins, when the provider says which text it cites. The Anthropic driver sets it.

When a reply goes to a model or provider other than the one that wrote it, or into a compaction summary, the cited addresses its text does not say are added to the copy that is sent, so the next model can still open them. Stored history is not changed.

New, from `@namzu/sdk/reply-sources`: `withoutListedSources(text, addresses)` returns a reply without the `Sources:` block of bare addresses the Anthropic driver adds under it, when every one of them is in `addresses`; a list the reply wrote itself is left alone. `withCitedAddresses(text, addresses)` returns the text followed by those of the addresses it does not say, as that block.
