---
'@namzu/ollama': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Ollama models that state their thinking levels can now be given one. The server names them in its model information, and until now the provider refused every `effort` while `/effort` and the app's effort menu said the provider does not say which levels the model takes.

`effort` is sent as `think`, `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` answer once the model's information was read, and `listModels` rows for the configured model carry the levels. `none` is offered where the model lets thinking be switched off. A level the model does not list is sent as the nearest one it does. A model whose server states no thinking levels still refuses `effort`.
