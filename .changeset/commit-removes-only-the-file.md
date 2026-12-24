---
'@namzu/cli': patch
---

Committing from the app a rename that only changes the case of a name, together with a removed file whose name a folder now has, no longer commits what that folder holds, ignored files included. Only the removal is committed.
