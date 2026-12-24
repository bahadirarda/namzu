---
'@namzu/cli': patch
---

Live voice is no longer told that a command answered as failed surely did nothing. An input can have gone out without being confirmed, so the model looks at the screen before it takes another way, and after a removal or a failed run of commands it goes on only with what is still undone.
