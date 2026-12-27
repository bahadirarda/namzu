---
'@namzu/anthropic': patch
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A web search asked for in the same reply as another tool call now runs. The service runs such a search on the next request, and it was left out of that request, so the search never ran and the model asked for it again. Finished searches also stay in later requests when the reply's thinking text was left out or the reply wrote no text. The search's activity is reported once, under the step that asked for it. It is still left out, and the model may ask again, when you write during that step, when new project instructions arrive with its results, or when the turn is at its last step.
