---
'@namzu/desktop': patch
---

Live voice no longer ends the session over words you typed that it has not had
yet. Its request to hang up is turned down, the session goes on, and it can hang
up again once it has them.
