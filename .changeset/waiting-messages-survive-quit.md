---
"@namzu/desktop": patch
---

Waiting messages now survive quitting or a crash. They come back marked "Paused" and nothing is sent until you resume them or press "Send now".

- A message that may already have reached Namzu says "Delivery not confirmed" and is never sent again by itself. "Put back in the box" gives you its words.
- Long pastes, attached text files up to 128 KB and pictures are kept with the message, up to 32 MB for all waiting messages together. A recording, a PDF or Office file, any other attached file over 128 KB, a picture over about 3 MB and whatever is past that total are not: the message keeps the file's name and is not sent without it.
- Archive and Delete now work on a conversation that is still working: one question, then Namzu stops the reply and does it. Waiting messages are kept by Archive and deleted by Delete.

The messages are stored in a new file, `desktop-waiting-messages.json`, which an older Namzu ignores.

A command you typed stays a command while its message waits, a restart for an update waits when a waiting message holds a file that could not be saved to disk, and ending the Windows session saves the words you typed last. A message removed or edited while "Send now" is still asking is not sent as it was, one the running reply turns out not to have received goes back to its place, and editing a queued message keeps its pasted stretches.
