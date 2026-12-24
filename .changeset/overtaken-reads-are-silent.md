---
'@namzu/desktop': patch
---

Sending a message no longer puts up "This conversation’s attachments changed while loading. Try again." when nothing is wrong. The same holds for the message about message settings changing while loading, which could appear when a setting was changed, or a conversation left, before its settings had been read.

Opening a conversation no longer puts up "This conversation changed while it was opening. Try again." when its engine started, its project changed or a saved key changed during the opening: the app reads the conversation again by itself, and words already in the message box stay there. A reply that starts while the conversation's history is being read no longer fails the opening either. A message remains only when the conversation keeps changing through three reads.
