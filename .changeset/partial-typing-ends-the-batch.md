---
'@namzu/sdk': minor
'@namzu/computer-use': minor
---

Typing that stops partway now ends the `computer_use` batch, so a following Return or click does not run in whatever has the keyboard by then. Hosts can say so with the new optional `interrupted` flag on `WindowInputResult` and on an `ok` `ComputerUseResult`. A host can also implement the new optional `ComputerUseHost.readForCheck`: the tool wraps the reads it makes only for its own checks in it, so they do not count as a look at the screen. On macOS, a key planned before the person clicked or typed elsewhere is no longer sent just because such a check ran in between.
