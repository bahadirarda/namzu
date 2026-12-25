---
'@namzu/desktop': patch
---

Fixes to sending while a reply runs or the network is gone. A follow-up starts
on the model chosen when you wrote it. Stop now also wins over a message held
while offline and over "Run in background and send now". A message stopped
while the model was still being chosen is kept in the waiting list, and you are
told if it cannot be saved. Cancel edit also cancels the replacement on a
message still waiting. A long paste is no longer dropped when it moves from the
message box to the waiting list; one too large to keep is refused when you
paste it. A crash right after a first message no longer detaches the
conversation from what the engine recorded.
