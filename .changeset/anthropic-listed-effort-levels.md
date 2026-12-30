---
'@namzu/anthropic': major
'@namzu/cli': patch
'@namzu/desktop': patch
---

The effort levels Anthropic's Models API lists for a model are now read. `listModels` rows carry `reasoningEffortLevels`, and once the list has been read the listed levels stand over the built-in table, both in what `reasoningEffortLevelsFor` answers and in which `effort` the provider accepts.

Breaking: `AnthropicProvider.reasoningEffortLevelsFor` now returns `readonly ReasoningEffort[] | undefined`, where it always returned a list. It answers `undefined` for a `claude-` model this version has no entry for, until the list has been read; it answered an empty list there. Code that reads the answer as a list must handle `undefined` (`provider.reasoningEffortLevelsFor(model) ?? []` keeps the old meaning). `/effort` then asks the list and offers what it names, instead of offering nothing.
