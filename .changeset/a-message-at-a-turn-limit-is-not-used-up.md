---
'@namzu/sdk': patch
---

A message written just before a step, token, spend or time limit ended the turn was added to the conversation and never answered. It is now left undelivered, so it is still yours: the terminal keeps it in the queue and the desktop app hands it back. A host that reads live messages through `inboundMessages`, a steering channel or a durable inbox finds it still there after the turn. A delegated agent, whose queue ends with its run, records it as before.
