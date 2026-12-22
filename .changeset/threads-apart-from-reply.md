---
'@namzu/cli': minor
---

A client that offers the `namzu/project-threads` capability now gets project threads that run apart
from the reply of the project chat: the reply ends when the chat is done, threads have their own
turn, budget and time limit, and what they end with is kept until a reply carries it, through a
restart too. `namzu/work/ended` says in a new `news` field which thread finished, failed or wrote.
The new method `namzu/project/threads/open` lets waiting and resumed threads start before the chat
has replied. A thread's request for approval that nobody can be asked is declined, not run. Other
clients and the terminal behave as before.
