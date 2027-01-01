---
'@namzu/openai': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A web search run by an OpenAI or Codex model now asks the service which pages it used, so the opened
step lists them as links and its line counts them. If the service refuses to be asked, the request
is sent again without that and the search works as before.
