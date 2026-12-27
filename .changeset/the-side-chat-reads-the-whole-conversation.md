---
'@namzu/cli': major
'@namzu/desktop': patch
---

A side chat (`/btw`, and the side conversation in the app) now answers from the whole conversation, tool results included, and may read, list and search files to do it. It runs on the conversation's own model, not on the small model, so that the service's prompt cache is reused; a side question therefore costs what a message of that model costs for the part not in the cache. No setting brings back the small model for it.

It still writes, runs and changes nothing: every other tool call is refused, the service's own web search is left out, reads stay inside the conversation's sandbox where it has one, a call that would ask you is refused rather than asked, and nothing of it enters the conversation or its saved history. Closing it discards it. While it looks something up, the working line says which file or search. It also answers in a conversation you have just reopened, before your next message. With Microsoft 365 Copilot, which keeps each conversation on its service, a side question is answered from a short excerpt as before.
