---
'@namzu/cli': patch
---

Shell commands that only look and were asked for in one reply run side by side, and each is reviewed without waiting for the one before it: an `ls` that comes with a long search answers at once. A command that changes something, or moves to another folder, still runs alone and in its place. A command that only looks is no longer recorded in the undo history, which it could not have changed.
