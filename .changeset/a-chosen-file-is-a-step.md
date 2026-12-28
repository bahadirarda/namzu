---
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Choosing a file in an Open or Save window on a Mac is now kept as a step, "chose a file", with neither its path nor the window's words. It was missing from the step trail and from "What I did", and in the computer bar a task that had done only that could be taken for one that had done nothing yet, and be run again.

`TrailRecorder` has a new method, `filePick`, which the host calls for this.
