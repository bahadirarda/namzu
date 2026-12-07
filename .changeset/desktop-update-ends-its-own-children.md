---
'@namzu/desktop': patch
---

An update no longer stops at "Couldn't update Namzu" on every restart when Namzu's own background service or an engine was still running. Before it switches version, Desktop now ends what it started in its own install folder (a few seconds at most) and leaves everything else alone. When something it did not start still holds the install, the message says which kind (the background service, or another copy of Namzu with its process number) instead of blaming other windows, the installed version stays whole, and Try again checks again. A failed-update message older than a day is dropped instead of coming back at every start. A machine that is already stuck on an older Desktop needs the one-time steps in the Desktop updates page of the docs; this change helps once it has been updated.
