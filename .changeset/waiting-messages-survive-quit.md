---
"@namzu/desktop": patch
---

Waiting messages now survive quitting or a crash. They come back marked "Paused" and nothing is sent until you resume them or press "Send now".

- A message that may already have reached Namzu says "Delivery not confirmed" and is never sent again by itself. "Put back in the box" gives you its words.
- Attached text files and pictures are kept with the message. A recording, a document or a very large picture is not; the message then names it and is not sent without it.
- Archive and Delete now work on a conversation that is still working: one question, then Namzu stops the reply and does it. Waiting messages are kept by Archive and deleted by Delete.

The messages are stored in a new file, `desktop-waiting-messages.json`, which an older Namzu ignores.
