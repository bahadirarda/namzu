---
'@namzu/desktop': patch
'@namzu/cli': minor
'@namzu/computer-use': minor
---

The Denied apps list is kept in more places. A screen recording (Windows) now leaves out every
picture taken while a listed app is on the recorded display, and records nothing done in it. Where
the list cannot be read, no picture and nothing done is kept, and the recording says why. It reads the
list of the project the recording was started from. A recording waits for every
change of the list, drops a picture that was being taken when it paused, and keeps its own list when a
second start is refused. Without a project, a list in your own or the computer's settings holds pictures
back.
`@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use`
exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.
