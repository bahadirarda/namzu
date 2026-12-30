---
'@namzu/desktop': patch
---

Desktop: pressing a key that queues a message (Tab, Ctrl+Enter or Cmd+Enter) on a "!" command line while a reply is running no longer runs the command. A command runs when you press Enter or Send, since it never waits: the send button no longer says "Queue message" for one, and touch screens no longer offer "Send after this reply".
