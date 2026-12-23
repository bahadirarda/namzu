---
'@namzu/cli': patch
---

Two Namzu windows in one folder no longer step on each other's threads. A thread one run is working, or has queued or waiting for a usage limit, is shown as held by another Namzu and is not marked interrupted, started again or changed from the other one. After a restart, `/overview stop` or `/overview pause` acts before any queued thread starts. A thread resumed from a different conversation than the one that started it is no longer begun again without its memory: Namzu names that conversation and says to resume it there, or to start it over with `/overview restart`. Closing one window no longer undoes a stop another window recorded.
