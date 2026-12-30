---
'@namzu/openai': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A compatible endpoint whose model list names effort levels in a `reasoning` object (`supported_efforts`, `default_effort`, `mandatory`, `default_enabled`, the shape OpenRouter publishes) now has those levels on its `listModels` rows, so they can be chosen. The levels its list names are also what `reasoningEffortLevelsFor` answers once the list was read, so a level the model does not have is moved to the nearest one it does.
