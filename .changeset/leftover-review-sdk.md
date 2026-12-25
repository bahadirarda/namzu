---
"@namzu/sdk": patch
---

Fixes around replies that fail part-way. A tool server brought back by hand has its tools, prompts and resources read again. A request that ran a hosted tool is not sent again to fit the context window, whatever class its error has. `collectChatCompletion` counts the tokens of a request that was retried or fell over before writing anything.
