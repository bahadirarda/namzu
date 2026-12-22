---
'@namzu/desktop': patch
---

In a project chat, threads now keep working after Namzu's reply has ended, and the chat is told when
they finish: Namzu starts a reply for it once no other thread is still working. After you press Stop,
and after a restart until you write again, no reply starts; the chat shows a line such as
`Thread “Name” finished.` and Namzu reads the result with your next message. Threads that were waiting
to start begin when you open the project chat, and a waiting thread says what it waits for. While no
reply is running, a thread cannot ask you for an approval: the request is declined and nothing runs.
