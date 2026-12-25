---
'@namzu/desktop': patch
---

Sending a message no longer puts up "This conversation’s attachments changed while loading. Try again." when nothing is wrong. The same holds for the message about message settings changing while loading, which could appear when a setting was changed, or a conversation left, before its settings had been read.

Opening a conversation no longer puts up "This conversation changed while it was opening. Try again." when its engine started, its project changed or a saved key changed during the opening: the app reads the conversation again by itself, and words already in the message box stay there. A reply that starts while the conversation is being opened no longer fails the opening either. A message remains only when the conversation keeps changing through several reads.

Around the same moments: a tab closed while its conversation was still opening stays closed; choosing a conversation another pane holds no longer leaves this pane loading; unsent words stay in the box when saving them fails, and a conversation that comes back to a pane shows the words last written in it; and the place you were reading is restored after a slow opening.
