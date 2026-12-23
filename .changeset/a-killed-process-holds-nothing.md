---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A conversation whose program was killed or crashed can be used again at once. Until now it was refused as in use for up to five minutes.

`isLeaseLive` now reads a lease as free when its holder is a turn holder (`turnHolder`) written in this place (`currentPlace`) and no process has that id any more; claiming, the running or interrupted state of a turn and every listing follow. It takes an optional third argument that replaces the process probe. A holder from another machine or container, one written by an older version without a place, another kind of holder name and a process id that is in use again wait for the expiry, as before. On macOS and Windows the place now includes the machine's own identity (the hardware UUID, the machine GUID), so two computers with the same name sharing a folder are told apart; holders written before this, and by a machine whose identity cannot be read, wait for the expiry. A writer judged gone that writes after all is still refused by its fence. If you hand a lease named by `turnHolder()` to another process, keep the process that claimed it running while the lease is used.
