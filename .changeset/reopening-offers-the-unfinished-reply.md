---
'@namzu/cli': minor
---

Opening a conversation whose last reply did not finish, because the program was closed, killed or crashed, or because the reply was paused on a service failure, now says so in one line and offers to go on: Enter (or `/resume`) continues the reply from its last saved step, Esc only takes the offer away, and a message starts a new reply. Nothing runs by itself. When no step of the reply was saved, the line says so and anything sent goes on from what was saved; `/resume` then opens the list instead of reporting a missing checkpoint.

A continued reply is now also told which tool calls were started after its last saved step, which are not part of what it reads, so that they are checked before being made again.
