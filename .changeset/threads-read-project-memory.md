---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Threads are now told what the project remembers: the curated memory files and the index of stored
memories, the same text the conversation that started them gets, at every request of the thread.
This adds that text to each thread's token use. Ordinary helper agents are unchanged.
