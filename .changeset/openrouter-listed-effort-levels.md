---
'@namzu/openrouter': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Reasoning levels that OpenRouter lists for a model are now offered. Until now `/effort`, `--effort` and the app's effort menu said the provider does not say which levels a model takes, although its model list names them.

`listModels` rows carry `reasoningEffortLevels` and `reasoningEffortDefault`, and the provider answers `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` once the list has been read. A model that cannot switch reasoning off is not offered `none`; a model whose reasoning is off unless asked for has `none` as its default. A model the list describes as having no effort choice answers with an empty list.

A level the model does not list is now sent as the nearest listed level below it (or the lowest one when none is below), where it used to be sent as given.
