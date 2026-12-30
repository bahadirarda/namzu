---
'@namzu/cli': patch
---

Changing the reasoning effort or fast mode while a reply is running now does what the terminal says.

- A level set with `/effort` applies from your next message, also when you send that message into the running reply: the request that carries it and the ones after it use the new level. Before, the whole reply kept the old one. Without a new message the reply stays at the level it began with.
- `/fast off` applies from the running reply's next request, so the higher rate ends there and not with the reply. Turning fast mode on applies from the next reply. The terminal now says which of the two it is.
- `Alt+T` (thinking on or off) works while a reply is running and follows the same rule as `/effort`. It used to be refused.
