---
'@namzu/desktop': patch
---

In a project conversation, threads now keep working after Namzu's reply has ended, and the conversation is told when
they finish: Namzu starts a reply for it once no other thread is still working. After you press Stop,
and after a restart until you write again, no reply starts; the conversation shows a line such as
`Thread “Name” finished.` and Namzu reads the result with your next message. Threads that were waiting
to start begin when you open the project conversation, and a waiting thread says what it waits for.
